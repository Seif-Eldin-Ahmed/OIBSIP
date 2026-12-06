const mongoose = require("mongoose");
const Order = require("../models/Order");

const { restoreOrderStock } = require("../controllers/orderController");
const xpayService = require("./xpayService");

const RETRY_DELAYS = [
  5 * 60 * 1000,
  15 * 60 * 1000,
  30 * 60 * 1000,
  60 * 60 * 1000,
  6 * 60 * 60 * 1000,
];

const STALE_PENDING_MINUTES = 10;

function getRetryDelay(attempts) {
  return RETRY_DELAYS[attempts - 1];
}

function getCancellationFilter(now, { includeExhaustedStale = false } = {}) {
  const stalePendingBefore = new Date(
    now.getTime() - STALE_PENDING_MINUTES * 60 * 1000,
  );

  const filter = {
    orderStatus: { $in: ["cancelled", "expired"] },
    "payment.method": "XPay",
    "payment.status": { $ne: "paid" },
    "payment.xpayPaymentId": {
      $exists: true,
      $nin: ["", null],
    },
    $or: [
      {
        "payment.xpayCancellation.status": {
          $in: ["not_requested", "failed"],
        },
        $and: [
          {
            $or: [
              { "payment.xpayCancellation.attempts": { $lt: RETRY_DELAYS.length } },
              { "payment.xpayCancellation.attempts": { $exists: false } },
            ],
          },
          {
            $or: [
              { "payment.xpayCancellation.nextRetryAt": null },
              {
                "payment.xpayCancellation.nextRetryAt": {
                  $lte: now,
                },
              },
            ],
          },
        ],
      },
      {
        "payment.xpayCancellation.status": {
          $exists: false,
        },
        $or: [
          { "payment.xpayCancellation.attempts": { $lt: RETRY_DELAYS.length } },
          { "payment.xpayCancellation.attempts": { $exists: false } },
        ],
      },
      {
        "payment.xpayCancellation.status": "pending",
        $and: [
          {
            $or: [
              { "payment.xpayCancellation.attempts": { $lt: RETRY_DELAYS.length } },
              { "payment.xpayCancellation.attempts": { $exists: false } },
            ],
          },
          {
            "payment.xpayCancellation.lastAttemptAt": {
              $lte: stalePendingBefore,
            },
          },
        ],
      },
    ],
  };

  if (includeExhaustedStale) {
    filter.$or.push({
      "payment.xpayCancellation.status": "pending",
      "payment.xpayCancellation.attempts": {
        $gte: RETRY_DELAYS.length,
      },
      "payment.xpayCancellation.lastAttemptAt": {
        $lte: stalePendingBefore,
      },
    });
  }

  return filter;
}

function getExhaustedStaleCancellationFilter(now) {
  const stalePendingBefore = new Date(
    now.getTime() - STALE_PENDING_MINUTES * 60 * 1000,
  );
  return {
    orderStatus: { $in: ["cancelled", "expired"] },
    "payment.method": "XPay",
    "payment.status": { $ne: "paid" },
    "payment.xpayPaymentId": { $exists: true, $nin: ["", null] },
    "payment.xpayCancellation.status": "pending",
    "payment.xpayCancellation.attempts": { $gte: RETRY_DELAYS.length },
    "payment.xpayCancellation.lastAttemptAt": { $lte: stalePendingBefore },
  };
}

function classifySession(session, expirationWasAccepted) {
  if (
    !session ||
    typeof session !== "object" ||
    !["open", "complete", "expired"].includes(session.status) ||
    !["paid", "unpaid", "no_payment_required"].includes(
      session.paymentStatus,
    )
  ) {
    throw new Error("XPay returned an incomplete or unrecognized session state");
  }

  if (session.paymentStatus === "paid") {
    return {
      status: "requires_review",
      reviewReason: "XPay reports this checkout session as paid; reconcile the payment before further action.",
    };
  }

  if (session.status === "expired") {
    return { status: expirationWasAccepted ? "succeeded" : "not_required" };
  }

  if (session.status === "complete") {
    return {
      status: "requires_review",
      reviewReason: "XPay checkout is complete but payment is not confirmed; asynchronous settlement may still occur.",
    };
  }

  if (session.status === "open") {
    throw new Error("XPay checkout session remains open and expiration is not confirmed");
  }

  throw new Error("XPay returned an unrecognized checkout state");
}

function sanitizeCancellationError(error) {
  return String(error?.message || "Unknown XPay cancellation error")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/sk_(?:test|live)_\S+/gi, "[redacted]")
    .slice(0, 500);
}

function isSessionStateConflict(error) {
  return (
    error?.status === 409 ||
    ["checkout_session_expired", "checkout_session_complete", "resource_invalid_state"].includes(
      error?.code,
    )
  );
}

function createXPayCancellationProcessor({
  OrderModel = Order,
  expireSession = xpayService.expireCheckoutSession,
  retrieveSession = xpayService.retrieveCheckoutSession,
} = {}) {
  return async function processXPayCancellation(
    orderId,
    now = new Date(),
  ) {
    // The pipeline claim increments exactly once and only if the same
    // document still satisfies all eligibility conditions.
    let order = await OrderModel.findOneAndUpdate(
      {
        _id: orderId,
        ...getCancellationFilter(now),
      },
      [
        {
          $set: {
            "payment.xpayCancellation.status": "pending",
            "payment.xpayCancellation.attempts": {
              $add: [
                { $ifNull: ["$payment.xpayCancellation.attempts", 0] },
                1,
              ],
            },
            "payment.xpayCancellation.requestedAt": {
              $ifNull: ["$payment.xpayCancellation.requestedAt", now],
            },
            "payment.xpayCancellation.lastAttemptAt": now,
            "payment.xpayCancellation.nextRetryAt": null,
            "payment.xpayCancellation.lastError": null,
            "payment.xpayCancellation.reviewReason": null,
          },
        },
      ],
      { new: true, updatePipeline: true },
    );

    let retrieveOnly = false;
    if (!order) {
      // At the attempt limit, reconcile a stale in-flight request with GET only.
      // Moving lastAttemptAt atomically prevents another worker claiming it.
      order = await OrderModel.findOneAndUpdate(
        getExhaustedStaleCancellationFilter(now),
        {
          $set: {
            "payment.xpayCancellation.lastAttemptAt": now,
            "payment.xpayCancellation.nextRetryAt": null,
          },
        },
        { new: true },
      );
      if (!order) return false;
      retrieveOnly = true;
    }

    const sessionId = order.payment.xpayPaymentId;
    const attempts = order.payment.xpayCancellation.attempts;
    const claimedAt = order.payment.xpayCancellation.lastAttemptAt;
    let outcome;

    try {
      let remoteSession;
      if (retrieveOnly) {
        remoteSession = await retrieveSession(sessionId);
        outcome = classifySession(remoteSession, false);
        if (outcome.status === "not_required") {
          outcome.lastError = "XPay confirms the session is expired; the previous expiration request outcome could not be confirmed.";
        }
      } else {
        try {
          remoteSession = await expireSession(sessionId);
        } catch (error) {
          if (!isSessionStateConflict(error)) throw error;
          remoteSession = await retrieveSession(sessionId);
          outcome = classifySession(remoteSession, false);
        }
      }

      if (!outcome) outcome = classifySession(remoteSession, true);

      const set = {
        "payment.xpayCancellation.status": outcome.status,
        "payment.xpayCancellation.nextRetryAt": null,
        "payment.xpayCancellation.lastError": null,
        "payment.xpayCancellation.reviewReason": outcome.reviewReason || null,
        "payment.xpayCancellation.lastError": outcome.lastError || null,
      };
      if (["succeeded", "not_required"].includes(outcome.status)) {
        set["payment.xpayCancellation.completedAt"] = new Date();
      }

      const result = await OrderModel.updateOne(
        {
          _id: order._id,
          orderStatus: { $in: ["cancelled", "expired"] },
          "payment.method": "XPay",
          "payment.status": { $ne: "paid" },
          "payment.xpayCancellation.status": "pending",
          "payment.xpayCancellation.attempts": attempts,
          "payment.xpayCancellation.lastAttemptAt": claimedAt,
        },
        { $set: set },
      );

      if (result.modifiedCount !== 1) return false;
      if (outcome.status === "succeeded") {
        console.log(`XPay session expiration confirmed for order ${order._id}.`);
      }
      return true;
    } catch (error) {
      const retryAt = attempts < RETRY_DELAYS.length
        ? new Date(now.getTime() + getRetryDelay(attempts))
        : null;
      const safeError = sanitizeCancellationError(error);

      const result = await OrderModel.updateOne(
        {
          _id: order._id,
          orderStatus: { $in: ["cancelled", "expired"] },
          "payment.method": "XPay",
          "payment.status": { $ne: "paid" },
          "payment.xpayCancellation.status": "pending",
          "payment.xpayCancellation.attempts": attempts,
          "payment.xpayCancellation.lastAttemptAt": claimedAt,
        },
        {
          $set: {
            "payment.xpayCancellation.status": "failed",
            "payment.xpayCancellation.nextRetryAt": retryAt,
            "payment.xpayCancellation.lastError": safeError,
            "payment.xpayCancellation.reviewReason": null,
          },
        },
      );

      if (result.modifiedCount !== 1) return false;
      console.error(
        `XPay cancellation attempt ${attempts} failed for order ${order._id}:`,
        safeError,
      );
      return true;
    }
  };
}

const processXPayCancellation = createXPayCancellationProcessor();

async function retryPendingXPayCancellations(now = new Date(), batchSize = 100) {
  const candidates = await Order.find(
    getCancellationFilter(now, { includeExhaustedStale: true }),
  )
    .select("_id")
    .limit(batchSize);

  let processedCount = 0;
  for (const candidate of candidates) {
    try {
      if (await processXPayCancellation(candidate._id, now)) processedCount++;
    } catch (error) {
      console.error(
        `Could not process XPay cancellation for order ${candidate._id}:`,
        sanitizeCancellationError(error),
      );
    }
  }
  return processedCount;
}

async function expireUnpaidOrders(
  now = new Date(),
  batchSize = 100,
  {
    OrderModel = Order,
    startSession = () => mongoose.startSession(),
    restoreStock = restoreOrderStock,
    processCancellations = retryPendingXPayCancellations,
  } = {},
) {
  const candidates = await OrderModel.find({
    orderStatus: "pending",
    "payment.status": { $ne: "paid" },
    expiresAt: { $lte: now },
    inventoryReleased: false,
  })
    .select("_id")
    .limit(batchSize);

  let expiredCount = 0;
  for (const { _id } of candidates) {
    const session = await startSession();
    try {
      const expired = await session.withTransaction(async () => {
        const order = await OrderModel.findOne({
          _id,
          orderStatus: "pending",
          "payment.status": { $ne: "paid" },
          expiresAt: { $lte: now },
          inventoryReleased: false,
        }).session(session);

        if (!order) return false;
        await restoreStock(order, session);
        order.orderStatus = "expired";
        order.statusHistory.push({
          status: "expired",
          changedAt: now,
          note: "Order expired before payment was completed",
        });
        await order.save({ session });
        return true;
      });
      if (expired) expiredCount++;
    } finally {
      await session.endSession();
    }
  }

  await processCancellations(now, batchSize);
  return expiredCount;
}

module.exports = {
  expireUnpaidOrders,
  processXPayCancellation,
  retryPendingXPayCancellations,
  createXPayCancellationProcessor,
  getCancellationFilter,
  classifySession,
  RETRY_DELAYS,
  STALE_PENDING_MINUTES,
};
