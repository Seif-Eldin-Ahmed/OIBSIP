const AppError = require("./AppError");

const ELIGIBLE_PAYMENT_STATUSES = new Set(["pending", "failed"]);

function parseXPayCaptureTimestamp(value) {
  if (typeof value !== "string") return null;

  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|([+-])(\d{2}):(\d{2}))$/i.exec(value);
  if (!match) return null;

  const [
    , yearText, monthText, dayText, hourText, minuteText, secondText,
    fraction = "", , zoneSign, zoneHourText, zoneMinuteText,
  ] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const zoneHour = Number(zoneHourText || 0);
  const zoneMinute = Number(zoneMinuteText || 0);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  if (
    year === 0 ||
    (zoneSign === "-" && zoneHour === 0 && zoneMinute === 0) ||
    month < 1 || month > 12 ||
    day < 1 || day > daysInMonth[month - 1] ||
    hour > 23 || minute > 59 || second > 59 ||
    zoneHour > 23 || zoneMinute > 59
  ) {
    return null;
  }

  // RFC 3339 leap seconds (second 60) are intentionally rejected because
  // JavaScript dates cannot represent them as a distinct instant.
  const offsetMinutes = zoneSign
    ? (zoneSign === "+" ? 1 : -1) * (zoneHour * 60 + zoneMinute)
    : 0;
  const wholeSecond = new Date(0);
  wholeSecond.setUTCFullYear(year, month - 1, day);
  wholeSecond.setUTCHours(hour, minute - offsetMinutes, second, 0);

  if (!Number.isFinite(wholeSecond.getTime())) return null;
  return { wholeSecond, fraction };
}

function compareCaptureTimestampToDate(captureTimestamp, date) {
  const dateMilliseconds = new Date(date).getTime();
  if (!captureTimestamp || !Number.isFinite(dateMilliseconds)) return null;

  const dateWholeSecond = Math.floor(dateMilliseconds / 1000) * 1000;
  const captureMilliseconds = captureTimestamp.wholeSecond.getTime();
  if (captureMilliseconds !== dateWholeSecond) {
    return captureMilliseconds < dateWholeSecond ? -1 : 1;
  }

  // Compare arbitrary RFC 3339 fractional precision without truncating it to
  // JavaScript's millisecond precision at the expiry/processing boundary.
  const dateFraction = String(dateMilliseconds - dateWholeSecond).padStart(3, "0");
  const captureFraction = captureTimestamp.fraction || "0";
  const precision = Math.max(dateFraction.length, captureFraction.length);
  const left = captureFraction.padEnd(precision, "0");
  const right = dateFraction.padEnd(precision, "0");
  return left === right ? 0 : left < right ? -1 : 1;
}

function assertXPayProviderPaymentIsValid(order, checkoutSession) {
  const paymentIntent = checkoutSession?.paymentIntent;
  const expectedAmount = Math.round(
    Number(order.pricing?.totalPrice) * 100,
  );
  if (
    !checkoutSession ||
    checkoutSession.paymentStatus !== "paid" ||
    checkoutSession.id !== order.payment?.xpayPaymentId ||
    !Number.isSafeInteger(Number(checkoutSession.amountTotal)) ||
    Number(checkoutSession.amountTotal) !== expectedAmount ||
    String(checkoutSession.currency).toUpperCase() !== "EGP" ||
    !paymentIntent ||
    typeof paymentIntent.id !== "string" ||
    paymentIntent.id !== checkoutSession.paymentIntentId ||
    paymentIntent.checkoutSessionId !== checkoutSession.id ||
    paymentIntent.status !== "SUCCEEDED" ||
    !Number.isSafeInteger(expectedAmount) ||
    paymentIntent.amount !== expectedAmount ||
    paymentIntent.amountReceived !== expectedAmount ||
    paymentIntent.currency !== "EGP" ||
    !Array.isArray(paymentIntent.charges) ||
    paymentIntent.charges.length === 0
  ) {
    throw new AppError(
      "XPay payment or refund details are incomplete; manual review is required",
      409,
    );
  }

  let successfulChargeCount = 0;
  let successfulCharge = null;
  for (const charge of paymentIntent.charges) {
    if (
      !charge ||
      typeof charge.id !== "string" ||
      charge.paymentIntentId !== paymentIntent.id ||
      !Number.isSafeInteger(charge.amount) ||
      charge.amount !== paymentIntent.amount ||
      !Number.isSafeInteger(charge.amountCaptured) ||
      charge.amountCaptured < 0 ||
      charge.amountCaptured > charge.amount ||
      !Number.isSafeInteger(charge.amountRefunded) ||
      charge.amountRefunded < 0 ||
      charge.amountRefunded > charge.amountCaptured ||
      charge.currency !== paymentIntent.currency ||
      typeof charge.refunded !== "boolean" ||
      !Array.isArray(charge.refunds) ||
      !["SUCCEEDED", "PENDING", "FAILED", "CANCELED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(charge.status)
    ) {
      throw new AppError(
        "XPay charge or refund details are incomplete; manual review is required",
        409,
      );
    }

    if (
      charge.status === "SUCCEEDED" &&
      charge.paid === true &&
      charge.captured === true &&
      charge.amountCaptured === charge.amount
    ) {
      successfulChargeCount += 1;
      successfulCharge = charge;
    }

    if (
      charge.amountRefunded > 0 ||
      charge.refunded ||
      ["REFUNDED", "PARTIALLY_REFUNDED"].includes(charge.status)
    ) {
      throw new AppError(
        "XPay reports a full or partial refund; manual review is required",
        409,
      );
    }

    for (const refund of charge.refunds) {
      if (
        !refund ||
        typeof refund.id !== "string" ||
        refund.paymentIntentId !== paymentIntent.id ||
        refund.chargeId !== charge.id ||
        !Number.isSafeInteger(refund.amount) ||
        refund.amount <= 0 ||
        refund.currency !== charge.currency ||
        !["SUCCEEDED", "FAILED", "PENDING", "REQUIRES_ACTION", "CANCELED"].includes(refund.status)
      ) {
        throw new AppError(
          "XPay refund details are ambiguous; manual review is required",
          409,
        );
      }
      if (refund.status !== "FAILED") {
        throw new AppError(
          "XPay reports a full or partial refund; manual review is required",
          409,
        );
      }
    }
  }

  if (successfulChargeCount !== 1) {
    throw new AppError(
      "XPay payment has no unique successful charge; manual review is required",
      409,
    );
  }

  // Only capturedAt on the provider-verified successful Charge is eligible
  // as evidence of capture time. Other timestamps (session/event timestamps)
  // describe checkout or delivery, not when funds were captured.
  return parseXPayCaptureTimestamp(successfulCharge.capturedAt);
}

function assertXPayPaymentCanBeRecorded(order, checkoutSession) {
  const paymentStatus = order.payment?.status;
  if (!ELIGIBLE_PAYMENT_STATUSES.has(paymentStatus)) {
    const message = paymentStatus === "refunded"
      ? "Refunded XPay payments cannot be marked as paid"
      : "This payment status cannot transition to paid";
    throw new AppError(message, 409);
  }

  return assertXPayProviderPaymentIsValid(order, checkoutSession);
}

function recordSuccessfulXPayPayment(order, checkoutSession, now = new Date()) {
  if (order.payment.status === "paid") {
    return {
      alreadyPaid: true,
      requiresReview:
        order.payment.xpayCancellation.status === "requires_review",
    };
  }

  const capturedAt = assertXPayPaymentCanBeRecorded(order, checkoutSession);

  order.payment.method = "XPay";
  order.payment.status = "paid";

  const transactionId =
    checkoutSession.paymentIntent?.id || checkoutSession.paymentIntentId;
  if (transactionId) order.payment.xpayTransactionId = transactionId;

  const captureIsNotFuture = Boolean(
    capturedAt && compareCaptureTimestampToDate(capturedAt, now) <= 0,
  );
  const beforeExpiryByProviderTime = Boolean(
    captureIsNotFuture && order.expiresAt &&
    compareCaptureTimestampToDate(capturedAt, order.expiresAt) < 0,
  );
  const expiredButReleased =
    order.orderStatus === "expired" && order.inventoryReleased === true;
  const canConfirm =
    order.orderStatus === "pending" &&
    order.inventoryReleased === false &&
    order.expiresAt &&
    beforeExpiryByProviderTime;

  if (canConfirm) {
    order.orderStatus = "confirmed";
    order.statusHistory.push({
      status: "confirmed",
      changedAt: now,
      note: "Payment confirmed successfully by XPay webhook",
    });
    return { confirmed: true, requiresReview: false };
  }

  if (expiredButReleased && beforeExpiryByProviderTime) {
    return {
      confirmed: false,
      requiresReview: false,
      recoverExpiredOrder: true,
      capturedAt,
    };
  }

  const expiredPendingOrder =
    order.orderStatus === "pending" &&
    order.expiresAt &&
    new Date(order.expiresAt).getTime() <= now.getTime();

  if (expiredPendingOrder) {
    order.orderStatus = "expired";
    order.statusHistory.push({
      status: "expired",
      changedAt: now,
      note: "Order expired before XPay payment confirmation",
    });
  }

  const reviewReason = !captureIsNotFuture
    ? "XPay capture timestamp is missing, invalid, or later than processing time; manual reconciliation is required."
    : expiredPendingOrder
    ? "Payment arrived after the order expiration time; the order expired and requires payment reconciliation."
    : "Payment received after order cancellation, expiration, or inventory release; manual reconciliation is required.";
  order.payment.xpayCancellation.status = "requires_review";
  order.payment.xpayCancellation.reviewReason = reviewReason;
  order.payment.xpayCancellation.nextRetryAt = null;

  return {
    confirmed: false,
    requiresReview: true,
    reviewReason,
    restoreInventory: expiredPendingOrder && order.inventoryReleased === false,
  };
}

async function processSuccessfulXPayPayment(
  order,
  checkoutSession,
  { now = new Date(), session, restoreOrderStock, reserveExpiredOrderStock } = {},
) {
  const result = recordSuccessfulXPayPayment(order, checkoutSession, now);
  if (result.recoverExpiredOrder) {
    if (typeof reserveExpiredOrderStock !== "function") {
      result.requiresReview = true;
      result.reviewReason = "Payment was captured before expiration, but inventory recovery is unavailable; manual review is required.";
    } else {
      const reserved = await reserveExpiredOrderStock(order, session);
      if (reserved) {
        order.orderStatus = "confirmed";
        order.statusHistory.push({
          status: "confirmed",
          changedAt: now,
          note: "Payment captured before expiration; inventory safely re-reserved after delayed XPay notification",
        });
        result.confirmed = true;
        result.requiresReview = false;
        result.recovered = true;
      } else {
        result.requiresReview = true;
        result.reviewReason = "Payment was captured before expiration, but inventory is no longer available; manual review is required.";
      }
    }
  }
  if (result.requiresReview && result.reviewReason) {
    order.payment.xpayCancellation.status = "requires_review";
    order.payment.xpayCancellation.reviewReason = result.reviewReason;
    order.payment.xpayCancellation.nextRetryAt = null;
  }
  if (result.restoreInventory) {
    if (typeof restoreOrderStock !== "function") {
      throw new Error("Inventory restoration handler is required for an expired paid order");
    }
    await restoreOrderStock(order, session);
  }
  return result;
}

function reviewPaidXPayOrder(order) {
  const orderCanBeFulfilled =
    order.inventoryReleased === false &&
    [
      "confirmed",
      "preparing",
      "out_for_delivery",
      "delivered",
    ].includes(order.orderStatus);

  if (orderCanBeFulfilled) {
    return {
      requiresReview:
        order.payment.xpayCancellation?.status ===
        "requires_review",
      changed: false,
    };
  }

  const reviewReason =
    "Payment is recorded but the order is cancelled, expired, or has released inventory";
  order.payment.xpayCancellation ||= {};
  const changed =
    order.payment.xpayCancellation.status !== "requires_review" ||
    order.payment.xpayCancellation.reviewReason !== reviewReason ||
    order.payment.xpayCancellation.nextRetryAt !== null;
  order.payment.xpayCancellation.status = "requires_review";
  order.payment.xpayCancellation.reviewReason = reviewReason;
  order.payment.xpayCancellation.nextRetryAt = null;

  return { requiresReview: true, reviewReason, changed };
}

module.exports = {
  assertXPayProviderPaymentIsValid,
  assertXPayPaymentCanBeRecorded,
  recordSuccessfulXPayPayment,
  processSuccessfulXPayPayment,
  reviewPaidXPayOrder,
};
