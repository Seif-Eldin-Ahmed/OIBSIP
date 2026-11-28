const test = require("node:test");
const assert = require("node:assert/strict");
const Order = require("../models/Order");
const Topping = require("../models/Topping");
const { reserveExpiredOrderStock } = require("../controllers/orderController");
const { expireUnpaidOrders } = require("../services/orderExpirationService");

function makeOrder() {
  return {
    _id: "order-1",
    orderStatus: "expired",
    inventoryReleased: true,
    payment: { status: "pending" },
    items: [{
      quantity: 1,
      base: { ingredientId: "base-1", name: "Base", quantity: 2 },
      sauce: { ingredientId: "sauce-1", name: "Sauce", quantity: 1 },
      cheese: { ingredientId: "cheese-1", name: "Cheese", quantity: 1 },
      vegetables: [],
    }],
  };
}

test("concurrent delayed recovery can claim an expired order only once", async (t) => {
  const originals = { orderUpdateOne: Order.updateOne, toppingUpdateOne: Topping.updateOne };
  t.after(() => {
    Order.updateOne = originals.orderUpdateOne;
    Topping.updateOne = originals.toppingUpdateOne;
  });

  const order = makeOrder();
  const stock = new Map([["base-1", 5], ["sauce-1", 5], ["cheese-1", 5]]);
  Order.updateOne = async (filter, update) => {
    if (filter.orderStatus !== order.orderStatus ||
        filter.inventoryReleased !== order.inventoryReleased ||
        order.payment.status !== "pending") return { modifiedCount: 0 };
    order.inventoryReleased = update.$set.inventoryReleased;
    return { modifiedCount: 1 };
  };
  Topping.updateOne = async (filter, update) => {
    const current = stock.get(filter._id);
    if (current < filter.stock.$gte) return { modifiedCount: 0 };
    stock.set(filter._id, current + update.$inc.stock);
    return { modifiedCount: 1 };
  };

  const outcomes = await Promise.all([
    reserveExpiredOrderStock(order, {}),
    reserveExpiredOrderStock(order, {}),
  ]);
  assert.equal(outcomes.filter(Boolean).length, 1);
  assert.equal(order.inventoryReleased, false);
  assert.deepEqual([...stock.values()], [3, 4, 4]);
});

test("unavailable ingredient rolls back partial stock reservation and releases claim", async (t) => {
  const originals = { orderUpdateOne: Order.updateOne, toppingUpdateOne: Topping.updateOne };
  t.after(() => {
    Order.updateOne = originals.orderUpdateOne;
    Topping.updateOne = originals.toppingUpdateOne;
  });

  const order = makeOrder();
  const stock = new Map([["base-1", 5], ["sauce-1", 0], ["cheese-1", 5]]);
  Order.updateOne = async (filter, update) => {
    if (filter.inventoryReleased !== order.inventoryReleased) return { modifiedCount: 0 };
    order.inventoryReleased = update.$set.inventoryReleased;
    return { modifiedCount: 1 };
  };
  Topping.updateOne = async (filter, update) => {
    const current = stock.get(filter._id);
    if (update.$inc.stock < 0 && current < filter.stock.$gte) return { modifiedCount: 0 };
    stock.set(filter._id, current + update.$inc.stock);
    return { modifiedCount: 1 };
  };

  assert.equal(await reserveExpiredOrderStock(order, {}), false);
  assert.equal(order.inventoryReleased, true);
  assert.deepEqual([...stock.values()], [5, 0, 5]);
});

test("expiration rechecks state and skips restoration when delayed payment wins the race", async () => {
  const order = {
    _id: "order-race",
    orderStatus: "pending",
    inventoryReleased: false,
    expiresAt: new Date(0),
    payment: { status: "pending" },
    statusHistory: [],
  };
  let enteredRecheck;
  let allowRecheck;
  const recheckStarted = new Promise((resolve) => { enteredRecheck = resolve; });
  const continueRecheck = new Promise((resolve) => { allowRecheck = resolve; });
  let restoreCalls = 0;
  const OrderModel = {
    find() {
      return { select() { return this; }, async limit() { return [{ _id: order._id }]; } };
    },
    findOne(filter) {
      return {
        async session() {
          enteredRecheck();
          await continueRecheck;
          return order.orderStatus === filter.orderStatus &&
            order.inventoryReleased === filter.inventoryReleased &&
            order.payment.status !== "paid"
            ? order
            : null;
        },
      };
    },
  };
  const expiration = expireUnpaidOrders(new Date(), 10, {
    OrderModel,
    startSession: async () => ({
      async withTransaction(callback) { return callback(); },
      async endSession() {},
    }),
    restoreStock: async () => { restoreCalls += 1; },
    processCancellations: async () => 0,
  });

  await recheckStarted;
  // The payment transaction commits its conditional order transition first.
  order.orderStatus = "confirmed";
  order.payment.status = "paid";
  order.inventoryReleased = false;
  allowRecheck();

  assert.equal(await expiration, 0);
  assert.equal(restoreCalls, 0);
  assert.equal(order.orderStatus, "confirmed");
});
