const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");

const Order = require("../models/Order");
const Topping = require("../models/Topping");
const PaymentWebhookEvent = require("../models/PaymentWebhookEvent");
const { handleXPayWebhook } = require("../controllers/paymentController");

const TEST_DATABASE_PREFIX = "integration_test_xpay_recovery_";
const WEBHOOK_SECRET = "whsec_mongodb_replica_integration_test_only";
const XPAY_SECRET = "sk_test_mongodb_replica_integration_only";

function verifyIsolatedUri(uri, expectedDatabaseName) {
  const parsed = new URL(uri);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const databaseName = decodeURIComponent(parsed.pathname.slice(1));

  assert.ok(
    ["127.0.0.1", "::1"].includes(host),
    `Refusing non-loopback MongoDB URI host: ${host}`,
  );
  assert.match(databaseName, /^integration_test_xpay_recovery_[a-f0-9]{24}$/);
  assert.equal(databaseName, expectedDatabaseName);
}

function signPayload(rawBody) {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto
    .createHmac("sha256", WEBHOOK_SECRET)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]))
    .digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

function responseRecorder() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function createRequestBarrier(expectedRequests, description, timeoutMs = 5_000) {
  let requests = 0;
  let release;
  let timeout;
  const allRequests = new Promise((resolve) => {
    release = resolve;
  });
  const timedBarrier = Promise.race([
    allRequests,
    new Promise((_, reject) => {
      timeout = setTimeout(() => {
        reject(new Error(`Timed out waiting for ${description}`));
      }, timeoutMs);
    }),
  ]).finally(() => {
    if (timeout) {
      clearTimeout(timeout);
      timeout = undefined;
    }
  });

  return async function waitForRequests() {
    requests += 1;
    if (requests === expectedRequests) release();
    await timedBarrier;
  };
}

function providerSession(order, capturedAt) {
  const paymentIntentId = `pi_${order._id}`;
  const amount = Math.round(order.pricing.totalPrice * 100);
  return {
    id: order.payment.xpayPaymentId,
    status: "complete",
    paymentStatus: "paid",
    amountTotal: amount,
    currency: "EGP",
    paymentIntentId,
    paymentIntent: {
      id: paymentIntentId,
      checkoutSessionId: order.payment.xpayPaymentId,
      status: "SUCCEEDED",
      amount,
      amountReceived: amount,
      currency: "EGP",
      charges: [{
        id: `ch_${order._id}`,
        paymentIntentId,
        amount,
        amountCaptured: amount,
        amountRefunded: 0,
        currency: "EGP",
        status: "SUCCEEDED",
        paid: true,
        captured: true,
        refunded: false,
        refunds: [],
        capturedAt,
      }],
    },
    metadata: {
      orderId: String(order._id),
      userId: String(order.user),
    },
  };
}

function webhookRequest(order, eventId) {
  const event = {
    id: eventId,
    type: "checkout.session.completed",
    data: {
      object: {
        id: order.payment.xpayPaymentId,
        paymentStatus: "paid",
        // The server must use the capturedAt from the subsequent provider API response.
        metadata: { untrusted: "webhook data is not capture-time proof" },
      },
    },
  };
  const rawBody = Buffer.from(JSON.stringify(event));
  return {
    rawBody,
    headers: { "xpay-signature": signPayload(rawBody) },
  };
}

function makeOrderDocument(toppings, { orderStatus = "expired" } = {}) {
  const toppingByCategory = Object.fromEntries(
    toppings.map((topping) => [topping.category, topping]),
  );
  const expiry = new Date(Date.now() - 10 * 60_000);
  const ingredients = {
    base: toppingByCategory.base,
    sauce: toppingByCategory.sauce,
    cheese: toppingByCategory.cheese,
    vegetable: toppingByCategory.vegetable,
  };
  const item = {
    pizza: {
      pizzaId: new mongoose.Types.ObjectId(),
      name: "Replica Integration Pizza",
      basePrice: 20,
    },
    size: {
      sizeId: new mongoose.Types.ObjectId(),
      name: "Regular",
      priceMultiplier: 1,
    },
    base: {
      ingredientId: ingredients.base._id,
      name: ingredients.base.name,
      category: "base",
      price: 3,
      quantity: 1,
      subtotal: 3,
    },
    sauce: {
      ingredientId: ingredients.sauce._id,
      name: ingredients.sauce.name,
      category: "sauce",
      price: 2,
      quantity: 1,
      subtotal: 2,
    },
    cheese: {
      ingredientId: ingredients.cheese._id,
      name: ingredients.cheese.name,
      category: "cheese",
      price: 4,
      quantity: 1,
      subtotal: 4,
    },
    vegetables: [{
      ingredientId: ingredients.vegetable._id,
      name: ingredients.vegetable.name,
      category: "vegetable",
      price: 2,
      quantity: 2,
      subtotal: 4,
    }],
    quantity: 2,
    unitPrice: 33,
    subtotal: 66,
  };

  return new Order({
    user: new mongoose.Types.ObjectId(),
    items: [item],
    deliveryAddress: {
      fullName: "Integration Test Customer",
      phone: "+201000000000",
      street: "Test Street",
      city: "Cairo",
    },
    pricing: { subtotal: 66, deliveryFee: 0, totalPrice: 66 },
    orderStatus,
    statusHistory: orderStatus === "expired"
      ? [{ status: "expired", changedAt: expiry, note: "Expired in test fixture" }]
      : [{ status: "cancelled", changedAt: expiry, note: "Terminal test fixture" }],
    payment: {
      method: "XPay",
      status: "pending",
      xpayPaymentId: `cs_test_${crypto.randomBytes(12).toString("hex")}`,
      xpayCheckoutUrl: "https://checkout.xpay.test/session",
      xpayCancellation: { status: "pending" },
    },
    inventoryReleased: true,
    expiresAt: expiry,
  });
}

async function seedScenario({ unavailableVegetable = false, orderStatus } = {}) {
  const suffix = crypto.randomBytes(6).toString("hex");
  const toppings = await Topping.create([
    { name: `Base ${suffix}`, category: "base", price: 3, stock: 30 },
    { name: `Sauce ${suffix}`, category: "sauce", price: 2, stock: 30 },
    { name: `Cheese ${suffix}`, category: "cheese", price: 4, stock: 30 },
    {
      name: `Vegetable ${suffix}`,
      category: "vegetable",
      price: 2,
      stock: unavailableVegetable ? 3 : 30,
    },
  ]);
  const order = makeOrderDocument(toppings, { orderStatus });
  await order.save();
  const beforeStocks = new Map(toppings.map((topping) => [
    String(topping._id), topping.stock,
  ]));
  return { order, toppings, beforeStocks };
}

function stubXPayFetch({ order, capturedAt, beforeRespond } = {}) {
  const originalFetch = global.fetch;
  const provider = providerSession(order, capturedAt);
  global.fetch = async (url, options) => {
    assert.match(String(url), /^https:\/\/api\.xpay\.app\/checkout\/sessions\//);
    assert.equal(options.method, "GET");
    if (beforeRespond) await beforeRespond();
    return {
      ok: true,
      status: 200,
      async text() { return JSON.stringify(provider); },
    };
  };
  return () => { global.fetch = originalFetch; };
}

async function sendWebhook(order, eventId) {
  const response = responseRecorder();
  await handleXPayWebhook(webhookRequest(order, eventId), response);
  return response;
}

async function persistedStocks(toppings) {
  const rows = await Topping.find({ _id: { $in: toppings.map(({ _id }) => _id) } })
    .lean();
  return new Map(rows.map((topping) => [String(topping._id), topping.stock]));
}

async function clearDatabase() {
  await Promise.all([
    Order.deleteMany({}),
    Topping.deleteMany({}),
    PaymentWebhookEvent.deleteMany({}),
  ]);
}

test("delayed XPay recovery uses real MongoDB Replica Set transactions", async (t) => {
  const originalEnv = {
    webhookSecret: process.env.XPAY_WEBHOOK_SECRET,
    secretKey: process.env.XPAY_SECRET_KEY,
    systemBinary: process.env.MONGOMS_SYSTEM_BINARY,
    downloadDir: process.env.MONGOMS_DOWNLOAD_DIR,
  };
  const originalFetch = global.fetch;
  let replSet;
  let connected = false;
  let expectedDatabaseName;

  try {
    // Force mongodb-memory-server to download/use its own pinned binary rather
    // than honoring a system-binary override from the caller's environment.
    process.env.MONGOMS_SYSTEM_BINARY = "";
    process.env.MONGOMS_DOWNLOAD_DIR = path.join(os.tmpdir(), "pomodoro-mongodb-memory-server");
    const { MongoMemoryReplSet } = require("mongodb-memory-server");
    process.env.XPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.XPAY_SECRET_KEY = XPAY_SECRET;

    const suffix = crypto.randomBytes(12).toString("hex");
    expectedDatabaseName = `${TEST_DATABASE_PREFIX}${suffix}`;
    assert.equal(
      mongoose.connection.readyState,
      0,
      "Integration tests require a fresh, disconnected Mongoose connection",
    );
    try {
      replSet = await MongoMemoryReplSet.create({
        binary: { version: "8.2.6", systemBinary: "" },
        replSet: { count: 1, storageEngine: "wiredTiger" },
      });
    } catch (error) {
      throw new Error(
        `Could not start the disposable MongoDB Replica Set; no configured database fallback was attempted: ${error.message}`,
        { cause: error },
      );
    }

    const uri = replSet.getUri(expectedDatabaseName);
    verifyIsolatedUri(uri, expectedDatabaseName);
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
    connected = true;

    // Build real indexes, including the unique webhook event ID index.
    await Promise.all([Order.init(), Topping.init(), PaymentWebhookEvent.init()]);

    await t.test("recovers an expired order and reserves every ingredient once", async () => {
      await clearDatabase();
      const { order, toppings, beforeStocks } = await seedScenario();
      const capturedAt = new Date(order.expiresAt.getTime() - 60_000).toISOString();
      const restoreFetch = stubXPayFetch({ order, capturedAt });
      try {
        const response = await sendWebhook(order, `evt_success_${order.id}`);
        assert.equal(response.statusCode, 200);
      } finally {
        restoreFetch();
      }

      const savedOrder = await Order.findById(order._id).lean();
      assert.equal(savedOrder.payment.status, "paid");
      assert.equal(savedOrder.orderStatus, "confirmed");
      assert.equal(savedOrder.inventoryReleased, false);
      assert.equal(savedOrder.statusHistory.filter((row) => row.status === "confirmed").length, 1);
      const afterStocks = await persistedStocks(toppings);
      for (const topping of toppings) {
        const required = topping.category === "vegetable" ? 4 : 2;
        assert.equal(afterStocks.get(String(topping._id)), beforeStocks.get(String(topping._id)) - required);
      }
      assert.equal(await PaymentWebhookEvent.countDocuments({ orderId: order._id, status: "processed" }), 1);
    });

    await t.test("insufficient later ingredient stock rolls back every reservation", async () => {
      await clearDatabase();
      const { order, toppings, beforeStocks } = await seedScenario({ unavailableVegetable: true });
      const restoreFetch = stubXPayFetch({
        order,
        capturedAt: new Date(order.expiresAt.getTime() - 60_000).toISOString(),
      });
      try {
        const response = await sendWebhook(order, `evt_stock_${order.id}`);
        assert.equal(response.statusCode, 200);
      } finally {
        restoreFetch();
      }

      const savedOrder = await Order.findById(order._id).lean();
      assert.equal(savedOrder.payment.status, "paid");
      assert.equal(savedOrder.orderStatus, "expired");
      assert.equal(savedOrder.inventoryReleased, true);
      assert.equal(savedOrder.payment.xpayCancellation.status, "requires_review");
      assert.match(savedOrder.payment.xpayCancellation.reviewReason, /inventory is no longer available/);
      assert.deepEqual(await persistedStocks(toppings), beforeStocks);
      assert.equal(await PaymentWebhookEvent.countDocuments({ orderId: order._id, status: "requires_review" }), 1);
    });

    await t.test("concurrent distinct webhook events reserve and confirm only once", async () => {
      await clearDatabase();
      const { order, toppings, beforeStocks } = await seedScenario();
      const waitForBothFetches = createRequestBarrier(
        2,
        "both distinct webhook requests to reach XPay retrieval",
      );
      const restoreFetch = stubXPayFetch({
        order,
        capturedAt: new Date(order.expiresAt.getTime() - 60_000).toISOString(),
        beforeRespond: waitForBothFetches,
      });
      try {
        const responses = await Promise.all([
          sendWebhook(order, `evt_concurrent_a_${order.id}`),
          sendWebhook(order, `evt_concurrent_b_${order.id}`),
        ]);
        assert.deepEqual(responses.map((response) => response.statusCode), [200, 200]);
      } finally {
        restoreFetch();
      }

      const savedOrder = await Order.findById(order._id).lean();
      assert.equal(savedOrder.payment.status, "paid");
      assert.equal(savedOrder.orderStatus, "confirmed");
      assert.equal(savedOrder.inventoryReleased, false);
      assert.equal(savedOrder.statusHistory.filter((row) => row.status === "confirmed").length, 1);
      const afterStocks = await persistedStocks(toppings);
      for (const topping of toppings) {
        const required = topping.category === "vegetable" ? 4 : 2;
        assert.equal(afterStocks.get(String(topping._id)), beforeStocks.get(String(topping._id)) - required);
      }
      assert.equal(await PaymentWebhookEvent.countDocuments({ orderId: order._id }), 2);
    });

    await t.test("concurrent delivery of the same webhook event is acknowledged once", async () => {
      await clearDatabase();
      const { order, toppings, beforeStocks } = await seedScenario();
      const waitForBothFetches = createRequestBarrier(
        2,
        "both duplicate webhook requests to reach XPay retrieval",
      );
      const restoreFetch = stubXPayFetch({
        order,
        capturedAt: new Date(order.expiresAt.getTime() - 60_000).toISOString(),
        beforeRespond: waitForBothFetches,
      });
      const eventId = `evt_duplicate_${order.id}`;
      const request = webhookRequest(order, eventId);
      const responses = [responseRecorder(), responseRecorder()];
      try {
        await Promise.all(responses.map((response) =>
          handleXPayWebhook(request, response),
        ));
      } finally {
        restoreFetch();
      }

      for (const response of responses) {
        assert.equal(response.statusCode, 200);
        assert.equal(response.body.success, true);
        assert.equal(response.body.received, true);
        assert.ok(response.body.duplicate === undefined || response.body.duplicate === true);
      }

      const savedOrder = await Order.findById(order._id).lean();
      assert.equal(savedOrder.payment.status, "paid");
      assert.equal(savedOrder.orderStatus, "confirmed");
      assert.equal(savedOrder.inventoryReleased, false);
      assert.equal(savedOrder.statusHistory.filter((row) => row.status === "confirmed").length, 1);
      const afterStocks = await persistedStocks(toppings);
      for (const topping of toppings) {
        const required = topping.category === "vegetable" ? 4 : 2;
        assert.equal(afterStocks.get(String(topping._id)), beforeStocks.get(String(topping._id)) - required);
      }
      assert.equal(await PaymentWebhookEvent.countDocuments({ eventId }), 1);
      assert.equal(await PaymentWebhookEvent.countDocuments({ orderId: order._id }), 1);
    });

    await t.test("terminal order transition prevents recovery and stock reservation", async () => {
      await clearDatabase();
      const { order, toppings, beforeStocks } = await seedScenario({ orderStatus: "cancelled" });
      const restoreFetch = stubXPayFetch({
        order,
        capturedAt: new Date(order.expiresAt.getTime() - 60_000).toISOString(),
      });
      try {
        const response = await sendWebhook(order, `evt_terminal_${order.id}`);
        assert.equal(response.statusCode, 200);
      } finally {
        restoreFetch();
      }

      const savedOrder = await Order.findById(order._id).lean();
      assert.equal(savedOrder.payment.status, "paid");
      assert.equal(savedOrder.orderStatus, "cancelled");
      assert.equal(savedOrder.inventoryReleased, true);
      assert.equal(savedOrder.payment.xpayCancellation.status, "requires_review");
      assert.deepEqual(await persistedStocks(toppings), beforeStocks);
      assert.equal(await PaymentWebhookEvent.countDocuments({ orderId: order._id, status: "requires_review" }), 1);
    });
  } finally {
    try {
      if (connected) {
        const actualDatabaseName = mongoose.connection.db?.databaseName;
        assert.equal(actualDatabaseName, expectedDatabaseName);
        assert.match(actualDatabaseName, /^integration_test_xpay_recovery_[a-f0-9]{24}$/);
        await mongoose.connection.db.dropDatabase();
      }
    } finally {
      try {
        await mongoose.disconnect();
      } finally {
        try {
          if (replSet) await replSet.stop();
        } finally {
          global.fetch = originalFetch;
          if (originalEnv.webhookSecret === undefined) delete process.env.XPAY_WEBHOOK_SECRET;
          else process.env.XPAY_WEBHOOK_SECRET = originalEnv.webhookSecret;
          if (originalEnv.secretKey === undefined) delete process.env.XPAY_SECRET_KEY;
          else process.env.XPAY_SECRET_KEY = originalEnv.secretKey;
          if (originalEnv.systemBinary === undefined) delete process.env.MONGOMS_SYSTEM_BINARY;
          else process.env.MONGOMS_SYSTEM_BINARY = originalEnv.systemBinary;
          if (originalEnv.downloadDir === undefined) delete process.env.MONGOMS_DOWNLOAD_DIR;
          else process.env.MONGOMS_DOWNLOAD_DIR = originalEnv.downloadDir;
        }
      }
    }
  }
});
