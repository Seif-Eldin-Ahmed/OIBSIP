const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Order = require("../models/Order");
const Topping = require("../models/Topping");
const {
  permanentlyDeleteTopping,
} = require("../controllers/toppingController");
const toppingRoutes = require("../routes/toppingRoutes");
const { protect } = require("../middleware/authMiddleware");

function replace(t, target, key, value) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

function installSession(t) {
  const session = {
    async withTransaction(callback) {
      await callback();
    },
    async endSession() {},
  };
  replace(t, mongoose, "startSession", async () => session);
  return session;
}

function responseCapture() {
  let response;
  return {
    get response() {
      return response;
    },
    res: {
      status(statusCode) {
        response = { statusCode };
        return this;
      },
      json(body) {
        response.body = body;
        return this;
      },
    },
  };
}

function mockSessionQuery(t, model, method, result, session) {
  replace(t, model, method, () => ({
    session: async (actualSession) => {
      assert.equal(actualSession, session);
      return result;
    },
  }));
}

test("permanent topping deletion is Admin protected", async () => {
  const routeIndex = toppingRoutes.stack.findIndex(
    (layer) => layer.route?.path === "/:id/permanent",
  );
  assert.notEqual(routeIndex, -1);

  const routeLayer = toppingRoutes.stack[routeIndex];
  assert.equal(routeLayer.route.methods.delete, true);
  assert.equal(
    routeLayer.route.stack.some(
      (layer) => layer.handle === permanentlyDeleteTopping,
    ),
    true,
  );
  const beforeRoute = toppingRoutes.stack
    .slice(0, routeIndex)
    .filter((layer) => !layer.route);
  assert.equal(beforeRoute[0].handle, protect);

  let authenticationError;
  await beforeRoute[0].handle(
    { headers: {} },
    {},
    (error) => {
      authenticationError = error;
    },
  );
  assert.equal(authenticationError.statusCode, 401);

  const adminRoleMiddleware = beforeRoute[1].handle;
  let roleError;
  adminRoleMiddleware(
    { user: { role: "customer" } },
    {},
    (error) => {
      roleError = error;
    },
  );
  assert.equal(roleError.statusCode, 403);

  let adminPassed = false;
  adminRoleMiddleware(
    { user: { role: "admin" } },
    {},
    () => {
      adminPassed = true;
    },
  );
  assert.equal(adminPassed, true);
});

test("permanent deletion removes only the unreferenced topping in its transaction", async (t) => {
  const session = installSession(t);
  const toppingId = new mongoose.Types.ObjectId();
  const topping = { _id: toppingId, name: "Mock ingredient" };
  let orderReferenceQuery;
  let deletionFilter;
  let deletionOptions;

  mockSessionQuery(t, Topping, "findById", topping, session);
  replace(t, Order, "exists", (query) => {
    orderReferenceQuery = query;
    return {
      session: async (actualSession) => {
        assert.equal(actualSession, session);
        return null;
      },
    };
  });
  replace(t, Topping, "deleteOne", async (filter, options) => {
    deletionFilter = filter;
    deletionOptions = options;
    return { deletedCount: 1 };
  });

  const capture = responseCapture();
  let nextError;
  await permanentlyDeleteTopping(
    { params: { id: String(toppingId) } },
    capture.res,
    (error) => {
      nextError = error;
    },
  );

  assert.equal(nextError, undefined);
  assert.deepEqual(orderReferenceQuery, {
    $or: [
      { "items.base.ingredientId": toppingId },
      { "items.sauce.ingredientId": toppingId },
      { "items.cheese.ingredientId": toppingId },
      { "items.vegetables.ingredientId": toppingId },
    ],
  });
  assert.deepEqual(deletionFilter, { _id: toppingId });
  assert.equal(deletionOptions.session, session);
  assert.equal(capture.response.statusCode, 200);
});

test("permanent deletion rejects a topping referenced by an order", async (t) => {
  const session = installSession(t);
  const toppingId = new mongoose.Types.ObjectId();
  mockSessionQuery(
    t,
    Topping,
    "findById",
    { _id: toppingId },
    session,
  );
  mockSessionQuery(
    t,
    Order,
    "exists",
    { _id: new mongoose.Types.ObjectId() },
    session,
  );
  let deleteCalled = false;
  replace(t, Topping, "deleteOne", async () => {
    deleteCalled = true;
    return { deletedCount: 1 };
  });

  let nextError;
  await permanentlyDeleteTopping(
    { params: { id: String(toppingId) } },
    responseCapture().res,
    (error) => {
      nextError = error;
    },
  );

  assert.equal(nextError.statusCode, 409);
  assert.match(nextError.message, /referenced by an order/);
  assert.equal(deleteCalled, false);
});

test("permanent deletion returns not found without deleting when topping is absent", async (t) => {
  const session = installSession(t);
  mockSessionQuery(t, Topping, "findById", null, session);
  let orderLookupCalled = false;
  replace(t, Order, "exists", () => {
    orderLookupCalled = true;
    return { session: async () => null };
  });
  let deleteCalled = false;
  replace(t, Topping, "deleteOne", async () => {
    deleteCalled = true;
    return { deletedCount: 1 };
  });

  let nextError;
  await permanentlyDeleteTopping(
    { params: { id: String(new mongoose.Types.ObjectId()) } },
    responseCapture().res,
    (error) => {
      nextError = error;
    },
  );

  assert.equal(nextError.statusCode, 404);
  assert.equal(orderLookupCalled, false);
  assert.equal(deleteCalled, false);
});
