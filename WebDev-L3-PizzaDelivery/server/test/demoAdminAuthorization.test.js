const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const User = require("../models/User");
const RefreshToken = require("../models/RefreshToken");
const { adminLogin, login } = require("../controllers/authController");
const orderRoutes = require("../routes/orderRoutes");
const pizzaRoutes = require("../routes/pizzaRoutes");
const toppingRoutes = require("../routes/toppingRoutes");
const paymentRoutes = require("../routes/paymentRoutes");
const authRoutes = require("../routes/authRoutes");

function replace(t, target, key, value) {
  const original = target[key];
  target[key] = value;
  t.after(() => {
    target[key] = original;
  });
}

function runRoleGate(gate, role) {
  let nextError;
  let passed = false;
  gate({ user: { role } }, {}, (error) => {
    nextError = error;
    if (!error) passed = true;
  });
  return { passed, error: nextError };
}

function findRoute(router, method, routePath) {
  const layer = router.stack.find((entry) =>
    entry.route?.path === routePath && entry.route.methods[method],
  );
  assert.ok(layer, `${method.toUpperCase()} ${routePath} should exist`);
  return layer.route.stack.map((entry) => entry.handle);
}

function makeLoginResponse() {
  return {
    statusCode: null,
    body: null,
    cookie() {},
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

async function attemptLogin(handler, role, t) {
  const user = {
    _id: new mongoose.Types.ObjectId(),
    name: `${role} test account`,
    email: `${role}@example.test`,
    role,
    isEmailVerified: true,
    comparePassword: async (password) => password === "test-password",
  };
  replace(t, User, "findOne", () => ({ select: async () => user }));
  const req = {
    body: { email: user.email, password: "test-password" },
    get: () => "authorization-test",
  };
  const res = makeLoginResponse();
  let nextError;
  await handler(req, res, (error) => { nextError = error; });
  return { res, nextError };
}

test("User schema accepts demoAdmin while retaining only the three supported roles", async () => {
  for (const role of ["customer", "admin", "demoAdmin"]) {
    const user = new User({
      name: "Role Test",
      email: `${role}@example.test`,
      password: "test-password",
      role,
    });
    await user.validate();
  }

  const invalid = new User({
    name: "Role Test",
    email: "invalid@example.test",
    password: "test-password",
    role: "superAdmin",
  });
  await assert.rejects(invalid.validate(), (error) => Boolean(error.errors.role));
});

test("existing admin login accepts admin and demoAdmin accounts", async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "demo-admin-auth-test-secret";
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  replace(t, RefreshToken, "create", async () => ({ _id: "mock-refresh-token" }));

  for (const role of ["admin", "demoAdmin"]) {
    const { res, nextError } = await attemptLogin(adminLogin, role, t);
    assert.equal(nextError, undefined);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.user.role, role);
    assert.equal(typeof res.body.accessToken, "string");
  }
});

test("customer login remains customer-only and admin login does not accept customers", async (t) => {
  for (const [handler, role] of [[login, "demoAdmin"], [adminLogin, "customer"]]) {
    const { res, nextError } = await attemptLogin(handler, role, t);
    assert.equal(res.body, null);
    assert.equal(nextError?.statusCode, 401);
  }
});

test("demoAdmin is allowed on every order-management and pizza mutation route", () => {
  const allowedRoutes = [
    [orderRoutes, "get", "/admin", 1],
    [orderRoutes, "get", "/admin/:orderId", 1],
    [orderRoutes, "patch", "/admin/:orderId/status", 1],
    [pizzaRoutes, "post", "/", 1],
    [pizzaRoutes, "patch", "/:id", 1],
    [pizzaRoutes, "delete", "/:id", 1],
  ];

  for (const [router, method, routePath, gateIndex] of allowedRoutes) {
    const gate = findRoute(router, method, routePath)[gateIndex];
    assert.equal(runRoleGate(gate, "demoAdmin").passed, true);
    assert.equal(runRoleGate(gate, "admin").passed, true);
    assert.equal(runRoleGate(gate, "customer").error?.statusCode, 403);
  }
});

test("demoAdmin is allowed on inventory routes but customer access remains denied", () => {
  const gates = toppingRoutes.stack.filter((layer) =>
    layer.name === "protect" || layer.name === "<anonymous>",
  );
  assert.equal(gates.length, 2);
  const roleGate = gates[1].handle;
  assert.equal(runRoleGate(roleGate, "demoAdmin").passed, true);
  assert.equal(runRoleGate(roleGate, "admin").passed, true);
  assert.equal(runRoleGate(roleGate, "customer").error?.statusCode, 403);
});

test("XPay reconciliation explicitly rejects demoAdmin at the backend", () => {
  const [protect, roleGate, controller] = findRoute(
    paymentRoutes,
    "post",
    "/xpay/reconcile/:orderId",
  );
  assert.equal(protect.name, "protect");
  assert.equal(controller.name, "reconcileXPayOrder");
  const denied = runRoleGate(roleGate, "demoAdmin");
  assert.equal(denied.passed, false);
  assert.equal(denied.error?.statusCode, 403);
  assert.equal(runRoleGate(roleGate, "admin").passed, true);
});

test("unrelated admin-only auth endpoint and customer order routes stay restricted", () => {
  const [, adminMeGate] = findRoute(authRoutes, "get", "/admin/me");
  assert.equal(runRoleGate(adminMeGate, "demoAdmin").error?.statusCode, 403);
  assert.equal(runRoleGate(adminMeGate, "admin").passed, true);

  const customerCreateGate = findRoute(orderRoutes, "post", "/")[2];
  assert.equal(runRoleGate(customerCreateGate, "customer").passed, true);
  assert.equal(runRoleGate(customerCreateGate, "demoAdmin").error?.statusCode, 403);
});
