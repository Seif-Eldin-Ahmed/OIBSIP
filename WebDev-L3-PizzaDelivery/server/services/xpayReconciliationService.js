const mongoose = require("mongoose");

const Order = require("../models/Order");
const {
  retrieveCheckoutSession,
} = require("./xpayService");
const {
  assertXPayProviderPaymentIsValid,
  assertXPayPaymentCanBeRecorded,
  processSuccessfulXPayPayment,
  reviewPaidXPayOrder,
} = require("../utils/paymentLifecycle");
const AppError = require("../utils/AppError");

const EXPECTED_CURRENCY = "EGP";
const RECONCILABLE_PAYMENT_STATUSES = new Set([
  "pending",
  "failed",
  "paid",
]);

function assertXPayOrder(order) {
  if (!order) throw new AppError("Order not found", 404);
  if (
    order.payment?.method !== "XPay" ||
    !order.payment?.xpayPaymentId
  ) {
    throw new AppError(
      "This order has no XPay checkout session to reconcile",
      409,
    );
  }
}

function assertReconciliablePaymentStatus(order) {
  const status = order.payment?.status;
  if (status === "refunded") {
    throw new AppError(
      "Refunded XPay payments cannot be reconciled",
      409,
    );
  }
  if (!RECONCILABLE_PAYMENT_STATUSES.has(status)) {
    throw new AppError(
      "This order has an unsupported payment status for reconciliation",
      409,
    );
  }
}

function verifySessionForOrder(order, checkoutSession) {
  assertXPayOrder(order);

  if (
    !checkoutSession ||
    checkoutSession.id !== order.payment.xpayPaymentId
  ) {
    throw new AppError(
      "XPay checkout session does not match this order",
      409,
    );
  }

  if (checkoutSession.paymentStatus !== "paid") {
    throw new AppError(
      "XPay has not confirmed payment for this order",
      409,
    );
  }

  if (
    checkoutSession.metadata?.orderId !== String(order._id)
  ) {
    throw new AppError(
      "XPay order metadata does not match this order",
      409,
    );
  }

  if (
    checkoutSession.metadata?.userId !== String(order.user)
  ) {
    throw new AppError(
      "XPay customer metadata does not match this order",
      409,
    );
  }

  const expectedAmount = Math.round(
    Number(order.pricing?.totalPrice) * 100,
  );
  const actualAmount = Number(checkoutSession.amountTotal);
  if (
    !Number.isSafeInteger(expectedAmount) ||
    !Number.isSafeInteger(actualAmount) ||
    actualAmount !== expectedAmount
  ) {
    throw new AppError(
      "XPay payment amount does not match this order",
      409,
    );
  }

  if (
    String(checkoutSession.currency).toUpperCase() !==
    EXPECTED_CURRENCY
  ) {
    throw new AppError(
      "XPay payment currency does not match this order",
      409,
    );
  }
}

function createXPayReconciliationService({
  mongooseInstance = mongoose,
  OrderModel = Order,
  retrieveSession = retrieveCheckoutSession,
  processPayment = processSuccessfulXPayPayment,
  restoreStock,
  reserveExpiredOrderStock,
} = {}) {
  if (typeof restoreStock !== "function") {
    throw new TypeError("An order stock restoration handler is required");
  }

  return async function reconcileXPayPayment(orderId) {
    if (!mongooseInstance.Types.ObjectId.isValid(orderId)) {
      throw new AppError("Invalid order ID", 400);
    }

    const initialOrder = await OrderModel.findById(orderId);
    assertXPayOrder(initialOrder);
    assertReconciliablePaymentStatus(initialOrder);

    let checkoutSession;
    try {
      checkoutSession = await retrieveSession(
        initialOrder.payment.xpayPaymentId,
      );
    } catch {
      throw new AppError(
        "Unable to verify payment and refund state with XPay. No order changes were made; manual review is required.",
        502,
      );
    }
    verifySessionForOrder(initialOrder, checkoutSession);
    if (initialOrder.payment.status === "paid") {
      assertXPayProviderPaymentIsValid(initialOrder, checkoutSession);
    } else {
      assertXPayPaymentCanBeRecorded(initialOrder, checkoutSession);
    }

    const mongoSession = await mongooseInstance.startSession();
    let result;

    try {
      await mongoSession.withTransaction(async () => {
        const order = await OrderModel.findById(orderId).session(
          mongoSession,
        );
        verifySessionForOrder(order, checkoutSession);
        assertReconciliablePaymentStatus(order);

        if (order.payment.status === "paid") {
          assertXPayProviderPaymentIsValid(order, checkoutSession);
          const reviewResult = reviewPaidXPayOrder(order);
          if (reviewResult.changed) {
            await order.save({ session: mongoSession });
          }
          result = {
            alreadyPaid: true,
            requiresReview: reviewResult.requiresReview,
            order,
          };
          return;
        }

        assertXPayPaymentCanBeRecorded(order, checkoutSession);

        const paymentResult = await processPayment(
          order,
          checkoutSession,
          {
            session: mongoSession,
            restoreOrderStock: restoreStock,
            reserveExpiredOrderStock,
          },
        );

        await order.save({ session: mongoSession });
        result = {
          alreadyPaid: Boolean(paymentResult.alreadyPaid),
          requiresReview: Boolean(paymentResult.requiresReview),
          order,
        };
      });
    } finally {
      await mongoSession.endSession();
    }

    return {
      paymentStatus: result.order.payment.status,
      orderStatus: result.order.orderStatus,
      alreadyPaid: result.alreadyPaid,
      reconciled: !result.alreadyPaid,
      requiresReview: result.requiresReview,
    };
  };
}

module.exports = {
  createXPayReconciliationService,
  verifySessionForOrder,
  assertReconciliablePaymentStatus,
};
