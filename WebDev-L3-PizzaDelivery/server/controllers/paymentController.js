const mongoose = require("mongoose");

const Order = require("../models/Order");
const PaymentWebhookEvent = require("../models/PaymentWebhookEvent");
const {
  restoreOrderStock,
  reserveExpiredOrderStock,
} = require("./orderController");
const AppError = require("../utils/AppError");

const {
  createCheckoutSession,
  retrieveCheckoutSession,
} = require("../services/xpayService");

const {
  verifyXPayWebhookSignature,
} = require("../utils/xpayWebhookUtils");
const {
  assertXPayProviderPaymentIsValid,
  assertXPayPaymentCanBeRecorded,
  processSuccessfulXPayPayment,
  reviewPaidXPayOrder,
} = require("../utils/paymentLifecycle");
const {
  createXPayReconciliationService,
} = require("../services/xpayReconciliationService");

const reconcileXPayPayment =
  createXPayReconciliationService({
    restoreStock: restoreOrderStock,
    reserveExpiredOrderStock,
  });

// ==========================================
// 1. Create XPay Checkout Session
// ==========================================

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

    // Reuse the existing checkout session if available.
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

async function reconcileXPayOrder(req, res, next) {
  try {
    const result = await reconcileXPayPayment(
      req.params.orderId,
    );
    return res.status(200).json({
      success: true,
      message: result.requiresReview
        ? "Payment verified; the order requires review."
        : result.alreadyPaid
          ? "Payment was already reconciled."
          : "XPay payment reconciled successfully.",
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

// ==========================================
// 2. Handle XPay Webhook
// ==========================================

async function handleXPayWebhook(req, res) {
  // Verify the original request body before parsing or processing it.
  let isValidSignature;

  try {
    isValidSignature = verifyXPayWebhookSignature(
      req.rawBody,
      req.headers["xpay-signature"],
    );
  } catch (error) {
    console.error(
      "XPay webhook configuration error:",
      error.message,
    );

    return res.status(500).json({
      success: false,
      message: "Webhook verification is not configured",
    });
  }

  if (!isValidSignature) {
    return res.status(400).json({
      success: false,
      message: "Invalid webhook signature",
    });
  }

  // Parse the verified raw body.
  let event;

  try {
    event = JSON.parse(req.rawBody.toString("utf8"));
  } catch {
    return res.status(400).json({
      success: false,
      message: "Invalid webhook payload",
    });
  }

  if (
    !event ||
    typeof event.id !== "string" ||
    !event.id.trim() ||
    typeof event.type !== "string"
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid webhook event",
    });
  }

  const eventId = event.id.trim();
  const eventType = event.type.trim();

  const successfulEvents = [
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
  ];

  const isSuccessfulEvent =
    successfulEvents.includes(eventType);

  const checkoutSession = event.data?.object;

  // A successful event must contain a valid Checkout Session.
  if (
    isSuccessfulEvent &&
    (!checkoutSession ||
      typeof checkoutSession.id !== "string")
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid checkout session in webhook",
    });
  }

  let providerVerificationReason = null;
  let verifiedCheckoutSession = checkoutSession;
  if (isSuccessfulEvent && checkoutSession.paymentStatus === "paid") {
    try {
      verifiedCheckoutSession = await retrieveCheckoutSession(
        checkoutSession.id,
      );
      if (verifiedCheckoutSession.paymentStatus !== "paid") {
        providerVerificationReason =
          "Current XPay payment state is not paid; manual review is required";
      }
    } catch {
      providerVerificationReason =
        "Current XPay payment and refund state could not be verified; manual review is required";
    }
  }

  const mongoSession = await mongoose.startSession();

  try {
    await mongoSession.withTransaction(async () => {
      // Check whether this exact event was already processed.
      const existingEvent =
        await PaymentWebhookEvent.findOne({
          eventId,
        }).session(mongoSession);

      if (existingEvent) {
        return;
      }

      let eventStatus = "processed";
      let reviewReason = providerVerificationReason;
      let orderId = null;

      if (providerVerificationReason) {
        eventStatus = "requires_review";
      }

      if (
        !providerVerificationReason &&
        isSuccessfulEvent &&
        verifiedCheckoutSession.paymentStatus === "paid"
      ) {
        const checkoutSession = verifiedCheckoutSession;
        const metadataOrderId =
          checkoutSession.metadata?.orderId;

        const metadataUserId =
          checkoutSession.metadata?.userId;

        // Match the Checkout Session to the stored order.
        const order = await Order.findOne({
          "payment.xpayPaymentId": checkoutSession.id,
        }).session(mongoSession);

        if (!order) {
          eventStatus = "requires_review";
          reviewReason =
            "No order matches the XPay checkout session";
        } else {
          orderId = order._id;

          const metadataMatches =
            metadataOrderId === String(order._id) &&
            metadataUserId === String(order.user);

          if (!metadataMatches) {
            eventStatus = "requires_review";
            reviewReason =
              "XPay metadata does not match the stored order";
          } else {
            const expectedAmount = Math.round(
              order.pricing.totalPrice * 100,
            );

            const actualAmount = Number(
              checkoutSession.amountTotal,
            );

            const amountMatches =
              Number.isSafeInteger(actualAmount) &&
              actualAmount === expectedAmount;

            const currencyMatches =
              String(
                checkoutSession.currency,
              ).toUpperCase() === "EGP";

            if (!amountMatches || !currencyMatches) {
              eventStatus = "requires_review";
              reviewReason =
                "Payment amount or currency does not match the order";
            } else {
              try {
                if (order.payment.status === "paid") {
                  assertXPayProviderPaymentIsValid(order, checkoutSession);
                } else {
                  assertXPayPaymentCanBeRecorded(order, checkoutSession);
                }
              } catch (error) {
                if (error.statusCode !== 409 || !error.isOperational) {
                  throw error;
                }
                eventStatus = "requires_review";
                reviewReason = error.message;
              }

              if (eventStatus !== "requires_review") {
                if (order.payment.status === "paid") {
                  // The payment has already been recorded.
                  // Do not confirm or process the order again.
                  const reviewResult = reviewPaidXPayOrder(order);
                  if (reviewResult.requiresReview) {
                    eventStatus = "requires_review";
                    reviewReason = reviewResult.reviewReason;
                  }
                  if (reviewResult.changed) {
                    await order.save({ session: mongoSession });
                  }
                } else {
                  const paymentResult = await processSuccessfulXPayPayment(
                    order,
                    checkoutSession,
                    {
                      session: mongoSession,
                      restoreOrderStock,
                      reserveExpiredOrderStock,
                    },
                  );

                  if (paymentResult.requiresReview) {
                    eventStatus = "requires_review";
                    reviewReason = paymentResult.reviewReason;
                  }

                  await order.save({
                    session: mongoSession,
                  });
                }
              }
            }
          }
        }
      }

      // Store the event in the same transaction as the order update.
      // The unique eventId index prevents duplicate processing.
      await PaymentWebhookEvent.create(
        [
          {
            eventId,
            eventType,
            orderId,
            status: eventStatus,
            reviewReason,
          },
        ],
        {
          session: mongoSession,
        },
      );
    });

    return res.status(200).json({
      success: true,
      received: true,
    });
  } catch (error) {
    // Another webhook request may have inserted the same event
    // concurrently. Treat duplicate delivery as successful.
    if (error.code === 11000) {
      return res.status(200).json({
        success: true,
        received: true,
        duplicate: true,
      });
    }

    console.error("XPay webhook processing error:", {
      eventId,
      eventType,
      error: error.message,
    });

    // A non-2xx response allows XPay to retry delivery.
    return res.status(500).json({
      success: false,
      message: "Webhook processing failed",
    });
  } finally {
    await mongoSession.endSession();
  }
}

// ==========================================
// Exports
// ==========================================

module.exports = {
  createXPayCheckout,
  reconcileXPayOrder,
  handleXPayWebhook,
};
