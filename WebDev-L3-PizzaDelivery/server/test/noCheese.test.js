const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const Pizza = require("../models/Pizza");
const PizzaSize = require("../models/PizzaSize");
const Topping = require("../models/Topping");
const Order = require("../models/Order");
const {
  calculatePizzaPrice,
} = require("../controllers/pizzaBuilderController");
const {
  cancelMyOrder,
  createOrder,
  restoreOrderStock,
} = require("../controllers/orderController");
const {
  expireUnpaidOrders,
} = require("../services/orderExpirationService");

const NO_CHEESE_ID = "__no_cheese__";

function objectId() {
  return new mongoose.Types.ObjectId();
}

function replace(t, target, key, value) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

function responseCapture() {
  let result;
  return {
    get result() {
      return result;
    },
    res: {
      status(statusCode) {
        result = { statusCode };
        return this;
      },
      json(body) {
        result.body = body;
        return this;
      },
    },
  };
}

function installPriceMocks(t, cheese) {
  const pizza = {
    _id: objectId(),
    name: "Test pizza",
    basePrice: 100,
    image: "",
  };
  const size = { _id: objectId(), name: "Regular", priceMultiplier: 1.5 };
  const base = { _id: objectId(), name: "Thin Crust", category: "base", price: 4 };
  const sauce = { _id: objectId(), name: "Tomato", category: "sauce", price: 3 };
  const vegetable = { _id: objectId(), name: "Olives", category: "vegetable", price: 2 };
  const ingredients = [base, sauce, vegetable, ...(cheese ? [cheese] : [])];
  let toppingQuery;

  replace(t, Pizza, "findOne", async () => pizza);
  replace(t, PizzaSize, "findOne", async () => size);
  replace(t, Topping, "find", async (query) => {
    toppingQuery = query;
    const selectedIds = new Set(query._id.$in.map(String));
    return ingredients.filter((ingredient) => selectedIds.has(String(ingredient._id)));
  });

  return {
    pizza,
    size,
    base,
    sauce,
    vegetable,
    get toppingQuery() {
      return toppingQuery;
    },
  };
}

function priceRequest(fixtures, cheeseId) {
  return {
    pizzaId: String(fixtures.pizza._id),
    sizeId: String(fixtures.size._id),
    baseId: String(fixtures.base._id),
    sauceId: String(fixtures.sauce._id),
    cheeseId,
    vegetableIds: [String(fixtures.vegetable._id)],
  };
}

async function calculate(request) {
  const capture = responseCapture();
  let error;
  await calculatePizzaPrice(
    { body: request },
    capture.res,
    (cause) => { error = cause; },
  );
  return { result: capture.result, error };
}

test("No Cheese quote is free and is excluded from topping lookup and ingredient details", async (t) => {
  const fixtures = installPriceMocks(t);
  const { result, error } = await calculate(priceRequest(fixtures, NO_CHEESE_ID));

  assert.equal(error, undefined);
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body.data.cheese, {
    id: NO_CHEESE_ID,
    name: "No Cheese",
    price: 0,
  });
  assert.equal(result.body.data.pricing.ingredientsPrice, 9);
  assert.equal(result.body.data.pricing.finalPrice, 159);
  assert.ok(!fixtures.toppingQuery._id.$in.includes(NO_CHEESE_ID));
  assert.ok(!result.body.data.ingredients.some((ingredient) => ingredient.category === "cheese"));
});

test("invalid non-sentinel cheese IDs remain rejected by quote validation", async () => {
  const { error } = await calculate({
    pizzaId: String(objectId()),
    sizeId: String(objectId()),
    baseId: String(objectId()),
    sauceId: String(objectId()),
    cheeseId: "not-an-object-id",
    vegetableIds: [],
  });
  assert.equal(error?.statusCode, 400);
  assert.equal(error?.message, "Invalid ID format");
});

test("No Cheese sentinel is not accepted in another price selection field", async () => {
  const { error } = await calculate({
    pizzaId: String(objectId()),
    sizeId: String(objectId()),
    baseId: NO_CHEESE_ID,
    sauceId: String(objectId()),
    cheeseId: String(objectId()),
    vegetableIds: [],
  });
  assert.equal(error?.statusCode, 400);
  assert.equal(error?.message, "Invalid ID format");
});

test("all real cheese types retain database pricing and lookup behavior", async (t) => {
  for (const [name, price] of [["Mozzarella", 20], ["Cheddar", 25], ["Parmesan", 30]]) {
    await t.test(name, async (subtest) => {
      const cheese = { _id: objectId(), name, category: "cheese", price };
      const fixtures = installPriceMocks(subtest, cheese);
      const { result, error } = await calculate(priceRequest(fixtures, String(cheese._id)));

      assert.equal(error, undefined);
      assert.equal(result.body.data.cheese.name, name);
      assert.equal(result.body.data.cheese.price, price);
      assert.ok(fixtures.toppingQuery._id.$in.includes(String(cheese._id)));
      assert.equal(result.body.data.pricing.ingredientsPrice, 9 + price);
      assert.equal(result.body.data.pricing.finalPrice, 159 + price);
    });
  }
});

function installOrderMocks(t, { cheese = null } = {}) {
  const userId = objectId();
  const pizza = { _id: objectId(), name: "Test pizza", basePrice: 100 };
  const size = { _id: objectId(), name: "Regular", priceMultiplier: 1.5 };
  const base = { _id: objectId(), name: "Thin Crust", category: "base", price: 10 };
  const sauce = { _id: objectId(), name: "Tomato", category: "sauce", price: 5 };
  const vegetable = { _id: objectId(), name: "Olives", category: "vegetable", price: 3 };
  const ingredients = [base, sauce, vegetable, ...(cheese ? [cheese] : [])];
  const updates = [];
  let toppingQuery;
  const session = {
    async withTransaction(work) { return work(); },
    async endSession() {},
  };

  replace(t, mongoose, "startSession", async () => session);
  replace(t, Pizza, "findOne", () => ({ session: async () => pizza }));
  replace(t, PizzaSize, "findOne", () => ({ session: async () => size }));
  replace(t, Topping, "find", (query) => {
    toppingQuery = query;
    return {
      session: async () => {
        const selectedIds = new Set(query._id.$in.map(String));
        return ingredients.filter((ingredient) => selectedIds.has(String(ingredient._id)));
      },
    };
  });
  replace(t, Topping, "findOneAndUpdate", async (filter, update) => {
    updates.push({ filter, update });
    return { _id: filter._id };
  });
  replace(t, Order, "create", async ([values]) => {
    const document = new Order(values);
    await document.validate();
    return [document];
  });

  return {
    userId,
    pizza,
    size,
    base,
    sauce,
    vegetable,
    updates,
    session,
    get toppingQuery() { return toppingQuery; },
  };
}

function orderRequest(fixtures, cheeseId) {
  return {
    user: { _id: fixtures.userId },
    body: {
      items: [{
        pizzaId: String(fixtures.pizza._id),
        sizeId: String(fixtures.size._id),
        baseId: String(fixtures.base._id),
        sauceId: String(fixtures.sauce._id),
        cheeseId,
        vegetableIds: [String(fixtures.vegetable._id)],
        quantity: 2,
      }],
      deliveryAddress: {
        fullName: "Test Customer",
        phone: "+20 100-123-4567",
        street: "1 Test Street",
        city: "Cairo",
      },
    },
  };
}

async function submitOrder(request) {
  const capture = responseCapture();
  let error;
  await createOrder(request, capture.res, (cause) => { error = cause; });
  return { result: capture.result, error };
}

test("No Cheese order validates as null and only other ingredients are queried and deducted", async (t) => {
  const fixtures = installOrderMocks(t);
  const { result, error } = await submitOrder(orderRequest(fixtures, NO_CHEESE_ID));

  assert.equal(error, undefined);
  assert.equal(result.statusCode, 201);
  assert.equal(result.body.data.order.items[0].cheese, null);
  assert.equal(result.body.data.order.items[0].unitPrice, 168);
  assert.equal(result.body.data.order.items[0].subtotal, 336);
  assert.equal(result.body.data.order.deliveryAddress.phone, "+201001234567");
  assert.ok(!fixtures.toppingQuery._id.$in.includes(NO_CHEESE_ID));
  assert.deepEqual(
    fixtures.updates.map(({ filter }) => String(filter._id)).sort(),
    [String(fixtures.base._id), String(fixtures.sauce._id), String(fixtures.vegetable._id)].sort(),
  );
  assert.ok(fixtures.updates.every(({ update }) => update.$inc.stock === -2));
});

test("invalid non-sentinel cheese IDs remain rejected before starting a transaction", async (t) => {
  let sessionStarted = false;
  replace(t, mongoose, "startSession", async () => { sessionStarted = true; throw new Error("unexpected session"); });
  const request = {
    user: { _id: objectId() },
    body: {
      items: [{
        pizzaId: String(objectId()),
        sizeId: String(objectId()),
        baseId: String(objectId()),
        sauceId: String(objectId()),
        cheeseId: "not-an-object-id",
        quantity: 1,
      }],
      deliveryAddress: { fullName: "Test", phone: "123456789", street: "1", city: "Cairo" },
    },
  };
  const { error } = await submitOrder(request);
  assert.equal(error?.message, "Invalid cheese ID");
  assert.equal(sessionStarted, false);

  request.body.items[0].baseId = NO_CHEESE_ID;
  request.body.items[0].cheeseId = NO_CHEESE_ID;
  const invalidBase = await submitOrder(request);
  assert.equal(invalidBase.error?.message, "Invalid base ID");
  assert.equal(sessionStarted, false);
});

test("invalid delivery phone numbers are rejected before starting a transaction", async (t) => {
  let sessionStarted = false;
  replace(t, mongoose, "startSession", async () => { sessionStarted = true; throw new Error("unexpected session"); });
  const request = {
    user: { _id: objectId() },
    body: {
      items: [{}],
      deliveryAddress: { fullName: "Test", phone: "call me", street: "1", city: "Cairo" },
    },
  };
  const { error } = await submitOrder(request);
  assert.match(error?.message || "", /valid phone number/);
  assert.equal(sessionStarted, false);
});

test("real cheese choices continue to be looked up, priced, snapshotted, and deducted", async (t) => {
  for (const [name, price] of [["Mozzarella", 20], ["Cheddar", 25], ["Parmesan", 30]]) {
    await t.test(name, async (subtest) => {
      const cheese = { _id: objectId(), name, category: "cheese", price };
      const fixtures = installOrderMocks(subtest, { cheese });
      const { result, error } = await submitOrder(orderRequest(fixtures, String(cheese._id)));
      const savedItem = result?.body.data.order.items[0];

      assert.equal(error, undefined);
      assert.equal(savedItem.cheese.name, name);
      assert.equal(savedItem.cheese.price, price);
      assert.equal(savedItem.unitPrice, 168 + price);
      assert.ok(fixtures.toppingQuery._id.$in.includes(String(cheese._id)));
      assert.ok(fixtures.updates.some(({ filter }) => String(filter._id) === String(cheese._id)));
    });
  }
});

function restorationOrder() {
  return {
    _id: objectId(),
    inventoryReleased: false,
    items: [{
      quantity: 2,
      base: { ingredientId: objectId(), name: "Base", quantity: 1 },
      sauce: { ingredientId: objectId(), name: "Sauce", quantity: 1 },
      cheese: null,
      vegetables: [],
    }],
    statusHistory: [],
    payment: { status: "pending", method: "pending" },
    orderStatus: "pending",
    expiresAt: new Date(Date.now() - 1000),
    async save() {},
  };
}

function installRestorationMocks(t) {
  const restored = [];
  replace(t, Order, "updateOne", async () => ({ modifiedCount: 1 }));
  replace(t, Topping, "updateOne", async (filter) => {
    restored.push(String(filter._id));
    return { matchedCount: 1 };
  });
  return restored;
}

test("customer cancellation restores other stock without touching cheese for null snapshots", async (t) => {
  const order = restorationOrder();
  const restored = installRestorationMocks(t);
  const session = {
    async withTransaction(work) { return work(); },
    async endSession() {},
  };
  replace(t, mongoose, "startSession", async () => session);
  replace(t, Order, "findOne", () => ({ session: async () => order }));
  const capture = responseCapture();
  let error;
  await cancelMyOrder(
    { params: { orderId: String(order._id) }, user: { _id: objectId() } },
    capture.res,
    (cause) => { error = cause; },
  );

  assert.equal(error, undefined);
  assert.equal(capture.result.statusCode, 200);
  assert.equal(order.orderStatus, "cancelled");
  assert.equal(restored.length, 2);
});

test("expiration restores other stock without touching cheese for null snapshots", async (t) => {
  const order = restorationOrder();
  const restored = installRestorationMocks(t);
  const session = {
    async withTransaction(work) { return work(); },
    async endSession() {},
  };
  const OrderModel = {
    find() {
      return {
        select() { return this; },
        async limit() { return [{ _id: order._id }]; },
      };
    },
    findOne() { return { session: async () => order }; },
  };
  const count = await expireUnpaidOrders(new Date(), 10, {
    OrderModel,
    startSession: async () => session,
    restoreStock: restoreOrderStock,
    processCancellations: async () => {},
  });

  assert.equal(count, 1);
  assert.equal(order.orderStatus, "expired");
  assert.equal(restored.length, 2);
});
