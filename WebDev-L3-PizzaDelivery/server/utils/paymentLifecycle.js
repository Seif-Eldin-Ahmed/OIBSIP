const AppError = require("./AppError");

const ELIGIBLE_PAYMENT_STATUSES = new Set(["pending", "failed"]);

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
}

function assertXPayPaymentCanBeRecorded(order, checkoutSession) {
  const paymentStatus = order.payment?.status;
  if (!ELIGIBLE_PAYMENT_STATUSES.has(paymentStatus)) {
    const message = paymentStatus === "refunded"
      ? "Refunded XPay payments cannot be marked as paid"
      : "This payment status cannot transition to paid";
    throw new AppError(message, 409);
  }

  assertXPayProviderPaymentIsValid(order, checkoutSession);
}

function recordSuccessfulXPayPayment(order, checkoutSession, now = new Date()) {
  if (order.payment.status === "paid") {
    return {
      alreadyPaid: true,
      requiresReview:
        order.payment.xpayCancellation.status === "requires_review",
    };
  }

  assertXPayPaymentCanBeRecorded(order, checkoutSession);

  order.payment.method = "XPay";
  order.payment.status = "paid";

  const transactionId =
    checkoutSession.paymentIntent?.id || checkoutSession.paymentIntentId;
  if (transactionId) order.payment.xpayTransactionId = transactionId;

  const canConfirm =
    order.orderStatus === "pending" &&
    order.inventoryReleased === false &&
    order.expiresAt &&
    new Date(order.expiresAt).getTime() > now.getTime();

  if (canConfirm) {
    order.orderStatus = "confirmed";
    order.statusHistory.push({
      status: "confirmed",
      changedAt: now,
      note: "Payment confirmed successfully by XPay webhook",
    });
    return { confirmed: true, requiresReview: false };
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

  const reviewReason = expiredPendingOrder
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
  { now = new Date(), session, restoreOrderStock } = {},
) {
  const result = recordSuccessfulXPayPayment(order, checkoutSession, now);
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
