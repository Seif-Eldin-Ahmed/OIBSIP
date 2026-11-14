const test = require("node:test");
const assert = require("node:assert/strict");
const {
  ALLOWED_STATUS_TRANSITIONS,
  TRACKING_LABELS,
  getTracking,
  getInventoryRequirements,
} = require("../utils/orderLifecycle");

test("order transitions follow the supported lifecycle and terminate", () => {
  assert.deepEqual(ALLOWED_STATUS_TRANSITIONS.pending, ["confirmed", "cancelled"]);
  assert.deepEqual(ALLOWED_STATUS_TRANSITIONS.confirmed, ["preparing", "cancelled"]);
  assert.deepEqual(ALLOWED_STATUS_TRANSITIONS.preparing, ["out_for_delivery"]);
  assert.deepEqual(ALLOWED_STATUS_TRANSITIONS.out_for_delivery, ["delivered"]);
  assert.deepEqual(ALLOWED_STATUS_TRANSITIONS.delivered, []);
  assert.deepEqual(ALLOWED_STATUS_TRANSITIONS.cancelled, []);
  assert.deepEqual(ALLOWED_STATUS_TRANSITIONS.expired, []);
});

test("tracking maps statuses to customer-facing labels", () => {
  assert.equal(TRACKING_LABELS.pending, "Order Received");
  assert.equal(TRACKING_LABELS.confirmed, "Order Received");
  assert.equal(TRACKING_LABELS.preparing, "In Kitchen");
  assert.equal(TRACKING_LABELS.out_for_delivery, "Sent to Delivery");
  assert.equal(TRACKING_LABELS.delivered, "Completed");
  assert.equal(getTracking({ _id: "id", orderStatus: "preparing", updatedAt: 1, statusHistory: [] }).statusLabel, "In Kitchen");
});

test("inventory restoration quantities aggregate each reserved ingredient exactly", () => {
  const items = [
    { quantity: 2, base: { ingredientId: "base", name: "Base", quantity: 1 }, sauce: { ingredientId: "sauce", name: "Sauce", quantity: 1 }, cheese: { ingredientId: "cheese", name: "Cheese", quantity: 1 }, vegetables: [{ ingredientId: "olive", name: "Olive", quantity: 2 }] },
    { quantity: 3, base: { ingredientId: "base", name: "Base", quantity: 1 }, sauce: { ingredientId: "sauce", name: "Sauce", quantity: 1 }, cheese: { ingredientId: "cheese", name: "Cheese", quantity: 1 }, vegetables: [] },
  ];
  const requirements = getInventoryRequirements(items);
  assert.equal(requirements.get("base").quantity, 5);
  assert.equal(requirements.get("olive").quantity, 4);
  assert.equal(requirements.size, 4);
});
