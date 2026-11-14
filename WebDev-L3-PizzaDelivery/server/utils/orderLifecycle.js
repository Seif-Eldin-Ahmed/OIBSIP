const ORDER_STATUSES = [
  "pending", "confirmed", "preparing", "out_for_delivery",
  "delivered", "cancelled", "expired",
];

const ALLOWED_STATUS_TRANSITIONS = Object.freeze({
  pending: ["confirmed", "cancelled"],
  confirmed: ["preparing", "cancelled"],
  preparing: ["out_for_delivery"],
  out_for_delivery: ["delivered"],
  delivered: [],
  cancelled: [],
  expired: [],
});

const TRACKING_LABELS = Object.freeze({
  pending: "Order Received",
  confirmed: "Order Received",
  preparing: "In Kitchen",
  out_for_delivery: "Sent to Delivery",
  delivered: "Completed",
  cancelled: "Cancelled",
  expired: "Expired",
});

function getTracking(order) {
  return {
    orderId: order._id,
    status: order.orderStatus,
    statusLabel: TRACKING_LABELS[order.orderStatus],
    updatedAt: order.updatedAt,
    statusHistory: order.statusHistory,
  };
}

function getInventoryRequirements(items) {
  const requirements = new Map();
  for (const item of items || []) {
    for (const ingredient of [item.base, item.sauce, item.cheese, ...(item.vegetables || [])].filter(Boolean)) {
      const id = ingredient.ingredientId.toString();
      const current = requirements.get(id) || { name: ingredient.name, quantity: 0 };
      current.quantity += ingredient.quantity * item.quantity;
      requirements.set(id, current);
    }
  }
  return requirements;
}

module.exports = { ORDER_STATUSES, ALLOWED_STATUS_TRANSITIONS, TRACKING_LABELS, getTracking, getInventoryRequirements };
