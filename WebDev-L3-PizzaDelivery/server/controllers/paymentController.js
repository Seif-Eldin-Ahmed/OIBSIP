const mongoose = require("mongoose");

const Order = require("../models/Order");
const AppError = require("../utils/AppError");
const {
  createCheckoutSession,
} = require("../services/xpayService");

async function createXPayCheckout(req, res, next) {
  try {
    const { orderId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(orderId)) {
      return next(new AppError("Invalid order ID", 400));
    }

    const order = await Order.findOne({
      _id: orderId,
      user: req.user._id,
    });

    if (!order) {
      return next(
        new AppError(
          "Order not found or does not belong to you",
          404,
        ),
      );
    }

    if (order.orderStatus !== "pending") {
      return next(
        new AppError(
          "Only pending orders can be paid",
          400,
        ),
      );
    }

    if (order.payment.status !== "pending") {
      return next(
        new AppError(
          "This order is not awaiting payment",
          400,
        ),
      );
    }

    if (order.inventoryReleased) {
      return next(
        new AppError(
          "Order inventory is no longer reserved",
          400,
        ),
      );
    }

    if (
      !order.expiresAt ||
      new Date(order.expiresAt).getTime() <= Date.now()
    ) {
      return next(
        new AppError("This order has expired", 400),
      );
    }

    // Reuse the existing checkout session if one was already created.
    if (
      order.payment.xpayPaymentId &&
      order.payment.xpayCheckoutUrl
    ) {
      return res.status(200).json({
        success: true,
        message:
          "Existing checkout session retrieved successfully",
        data: {
          orderId: order._id,
          sessionId: order.payment.xpayPaymentId,
          checkoutUrl: order.payment.xpayCheckoutUrl,
        },
      });
    }

    let session;

    try {
      session = await createCheckoutSession({
        order,
        user: req.user,
      });
    } catch (error) {
      console.error("XPay checkout error:", error.message);

      return next(
        new AppError(
          "Unable to create payment checkout session",
          502,
        ),
      );
    }

    const expectedAmount = Math.round(
      order.pricing.totalPrice * 100,
    );

    const actualAmount = Number(session.amountTotal);

    if (
      !Number.isFinite(actualAmount) ||
      actualAmount !== expectedAmount ||
      String(session.currency).toUpperCase() !== "EGP"
    ) {
      console.error("XPay checkout amount mismatch:", {
        orderId: String(order._id),
        expectedAmount,
        actualAmount: session.amountTotal,
        expectedCurrency: "EGP",
        actualCurrency: session.currency,
      });

      return next(
        new AppError(
          "Payment amount verification failed",
          502,
        ),
      );
    }

    order.payment.method = "XPay";
    order.payment.xpayPaymentId = session.sessionId;
    order.payment.xpayCheckoutUrl = session.checkoutUrl;

    await order.save();

    return res.status(201).json({
      success: true,
      message: "Checkout session created successfully",
      data: {
        orderId: order._id,
        sessionId: session.sessionId,
        checkoutUrl: session.checkoutUrl,
      },
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  createXPayCheckout,
};
