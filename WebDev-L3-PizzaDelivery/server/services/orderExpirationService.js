const mongoose = require("mongoose");
const Order = require("../models/Order");

const {
  restoreOrderStock,
} = require("../controllers/orderController");

const { expireCheckoutSession } = require("./xpayService");

async function expireUnpaidOrders(
  now = new Date(),
  batchSize = 100,
) {
  const candidates = await Order.find({
    orderStatus: "pending",
    "payment.status": { $ne: "paid" },
    expiresAt: { $lte: now },
    inventoryReleased: false,
  })
    .select("_id")
    .limit(batchSize);

  let expiredCount = 0;

  for (const { _id } of candidates) {
    const session = await mongoose.startSession();

    let expiredOrder = null;

    try {
      const expired = await session.withTransaction(
        async () => {
          const order = await Order.findOne({
            _id,
            orderStatus: "pending",
            "payment.status": { $ne: "paid" },
            expiresAt: { $lte: now },
            inventoryReleased: false,
          }).session(session);

          if (!order) return false;

          await restoreOrderStock(order, session);

          order.orderStatus = "expired";

          order.statusHistory.push({
            status: "expired",
            changedAt: now,
            note: "Order expired before payment was completed",
          });

          await order.save({ session });

          expiredOrder = {
            orderId: String(order._id),
            xpaySessionId: order.payment?.xpayPaymentId,
            paymentMethod: order.payment?.method,
          };

          return true;
        },
      );

      if (expired) {
        expiredCount++;

        // Cancel the remote XPay session only after the DB transaction succeeds.
        if (
          expiredOrder.paymentMethod === "XPay" &&
          expiredOrder.xpaySessionId
        ) {
          try {
            await expireCheckoutSession(
              expiredOrder.xpaySessionId,
            );
          } catch (error) {
            console.error(
              `Failed to expire XPay session for order ${expiredOrder.orderId}:`,
              error.message,
            );
          }
        }
      }
    } finally {
      await session.endSession();
    }
  }

  return expiredCount;
}

module.exports = {
  expireUnpaidOrders,
};
