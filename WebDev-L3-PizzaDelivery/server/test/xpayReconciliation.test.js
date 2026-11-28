const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");

const Order = require("../models/Order");
const Topping = require("../models/Topping");
const PaymentWebhookEvent = require("../models/PaymentWebhookEvent");
const AppError = require("../utils/AppError");
const errorMiddleware = require("../middleware/errorMiddleware");
const { protect } = require("../middleware/authMiddleware");
const paymentRoutes = require("../routes/paymentRoutes");
const { handleXPayWebhook } = require("../controllers/paymentController");
const {
  createXPayReconciliationService,
} = require("../services/xpayReconciliationService");
const {
  processSuccessfulXPayPayment,
} = require("../utils/paymentLifecycle");

const ORDER_ID = "507f1f77bcf86cd799439011";
const USER_ID = "507f1f77bcf86cd799439012";
const SESSION_ID = "cs_test_reconcile_123";
const WEBHOOK_SECRET = "whsec_reconciliation_test_only";

function makeOrder(overrides = {}) {
  const order = {
    _id: ORDER_ID,
    user: USER_ID,
    orderStatus: "pending",
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    inventoryReleased: false,
    pricing: { totalPrice: 524 },
    statusHistory: [],
    payment: {
      method: "XPay",
      status: "pending",
      xpayPaymentId: SESSION_ID,
      xpayTransactionId: null,
      xpayCancellation: {
        status: "not_requested",
        reviewReason: null,
        nextRetryAt: null,
      },
    },
    saveCalls: 0,
    lastSaveSession: null,
    async save(options = {}) {
      this.saveCalls += 1;
      this.lastSaveSession = options.session || null;
    },
    ...overrides,
  };
  order.payment = { ...makeOrderPayment(), ...overrides.payment };
  return order;
}

function makeOrderPayment() {
  return {
    method: "XPay",
    status: "pending",
    xpayPaymentId: SESSION_ID,
    xpayTransactionId: null,
    xpayCancellation: {
      status: "not_requested",
      reviewReason: null,
      nextRetryAt: null,
    },
  };
}

function makeCheckoutSession(order, overrides = {}) {
  const paymentIntentId = "pi_reconciliation_test";
  return {
    id: SESSION_ID,
    status: "complete",
    paymentStatus: "paid",
    amountTotal: 52400,
    currency: "EGP",
    paymentIntentId,
    paymentIntent: {
      id: paymentIntentId,
      checkoutSessionId: SESSION_ID,
      status: "SUCCEEDED",
      amount: 52400,
      amountReceived: 52400,
      currency: "EGP",
      charges: [{
        id: "ch_reconciliation_test",
        paymentIntentId,
        amount: 52400,
        amountCaptured: 52400,
        currency: "EGP",
        status: "SUCCEEDED",
        paid: true,
        captured: true,
        capturedAt: new Date(Date.now() - 1_000).toISOString(),
        amountRefunded: 0,
        refunded: false,
        refunds: [],
      }],
    },
    metadata: {
      orderId: String(order._id),
      userId: String(order.user),
    },
    ...overrides,
  };
}

function invalidProviderSessions(order) {
  return [
    ["missing PaymentIntent", (session) => { session.paymentIntent = null; }],
    ["missing charge data", (session) => { session.paymentIntent.charges = []; }],
    ["missing refund data", (session) => { session.paymentIntent.charges[0].refunds = null; }],
    ["ambiguous refund data", (session) => { session.paymentIntent.charges[0].refunds = [{}]; }],
    ["full refund", (session) => {
      session.paymentIntent.status = "REFUNDED";
      session.paymentIntent.charges[0].status = "REFUNDED";
      session.paymentIntent.charges[0].amountRefunded = 52400;
      session.paymentIntent.charges[0].refunded = true;
      session.paymentIntent.charges[0].refunds = [{
        id: "re_full_paid_order",
        paymentIntentId: session.paymentIntent.id,
        chargeId: "ch_reconciliation_test",
        amount: 52400,
        currency: "EGP",
        status: "SUCCEEDED",
      }];
    }],
    ["partial refund", (session) => {
      session.paymentIntent.status = "PARTIALLY_REFUNDED";
      session.paymentIntent.charges[0].status = "PARTIALLY_REFUNDED";
      session.paymentIntent.charges[0].amountRefunded = 5000;
      session.paymentIntent.charges[0].refunds = [{
        id: "re_partial_paid_order",
        paymentIntentId: session.paymentIntent.id,
        chargeId: "ch_reconciliation_test",
        amount: 5000,
        currency: "EGP",
        status: "SUCCEEDED",
      }];
    }],
    ["inconsistent amounts", (session) => { session.paymentIntent.charges[0].amount -= 1; }],
    ["inconsistent charge status", (session) => { session.paymentIntent.charges[0].paid = false; }],
  ].map(([label, mutate]) => {
    const session = makeCheckoutSession(order);
    mutate(session);
    return [label, session];
  });
}

function makeHarness({
  order = makeOrder(),
  checkoutSession,
  retrieveError,
  processPayment = processSuccessfulXPayPayment,
  restoreStock = async () => {},
  startSession,
} = {}) {
  let retrievalCalls = 0;
  let processCalls = 0;
  let transactionCalls = 0;
  let lastSession = null;
  const storedOrder = order;
  const checkout = checkoutSession || makeCheckoutSession(storedOrder);
  const defaultStartSession = async () => {
    lastSession = {
      async withTransaction(callback) {
      transactionCalls += 1;
      return callback();
      },
      async endSession() {},
    };
    return lastSession;
  };
  const OrderModel = {
    findById() {
      const query = {
        session: async () => storedOrder,
        then(resolve, reject) {
          return Promise.resolve(storedOrder).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const service = createXPayReconciliationService({
    mongooseInstance: {
      Types: mongoose.Types,
      startSession: startSession || defaultStartSession,
    },
    OrderModel,
    retrieveSession: async () => {
      retrievalCalls += 1;
      if (retrieveError) throw retrieveError;
      return checkout;
    },
    processPayment: async (...args) => {
      processCalls += 1;
      return processPayment(...args);
    },
    restoreStock,
  });

  return {
    order: storedOrder,
    service,
    get retrievalCalls() { return retrievalCalls; },
    get processCalls() { return processCalls; },
    get transactionCalls() { return transactionCalls; },
    get lastSession() { return lastSession; },
  };
}

async function deliverSignedWebhook(
  t,
  order,
  checkoutSession,
  eventId,
  providerCheckoutSession = checkoutSession,
) {
  const originals = {
    startSession: mongoose.startSession,
    orderFindOne: Order.findOne,
    orderUpdateOne: Order.updateOne,
    toppingUpdateOne: Topping.updateOne,
    eventFindOne: PaymentWebhookEvent.findOne,
    eventCreate: PaymentWebhookEvent.create,
    webhookSecret: process.env.XPAY_WEBHOOK_SECRET,
    secretKey: process.env.XPAY_SECRET_KEY,
    fetch: global.fetch,
  };
  const eventRecords = [];
  let inventoryWrites = 0;
  t.after(() => {
    mongoose.startSession = originals.startSession;
    Order.findOne = originals.orderFindOne;
    Order.updateOne = originals.orderUpdateOne;
    Topping.updateOne = originals.toppingUpdateOne;
    PaymentWebhookEvent.findOne = originals.eventFindOne;
    PaymentWebhookEvent.create = originals.eventCreate;
    global.fetch = originals.fetch;
    if (originals.webhookSecret === undefined) delete process.env.XPAY_WEBHOOK_SECRET;
    else process.env.XPAY_WEBHOOK_SECRET = originals.webhookSecret;
    if (originals.secretKey === undefined) delete process.env.XPAY_SECRET_KEY;
    else process.env.XPAY_SECRET_KEY = originals.secretKey;
  });

  mongoose.startSession = async () => ({
    async withTransaction(callback) { return callback(); },
    async endSession() {},
  });
  Order.findOne = () => ({ session: async () => order });
  Order.updateOne = async () => {
    inventoryWrites += 1;
    order.inventoryReleased = true;
    return { modifiedCount: 1 };
  };
  Topping.updateOne = async () => {
    inventoryWrites += 1;
    return { matchedCount: 1 };
  };
  PaymentWebhookEvent.findOne = () => ({ session: async () => null });
  PaymentWebhookEvent.create = async ([event]) => { eventRecords.push(event); };
  process.env.XPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
  process.env.XPAY_SECRET_KEY = "sk_test_reconciliation_test_only";
  global.fetch = async () => {
    if (providerCheckoutSession instanceof Error) throw providerCheckoutSession;
    return {
      ok: true,
      async text() { return JSON.stringify(providerCheckoutSession); },
    };
  };

  const event = {
    id: eventId,
    type: "checkout.session.completed",
    data: { object: checkoutSession },
  };
  const rawBody = Buffer.from(JSON.stringify(event));
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto
    .createHmac("sha256", WEBHOOK_SECRET)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]))
    .digest("hex");
  const response = {
    statusCode: null,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
  };

  await handleXPayWebhook({
    rawBody,
    headers: { "xpay-signature": `t=${timestamp},v1=${signature}` },
  }, response);
  return { response, eventRecords, get inventoryWrites() { return inventoryWrites; } };
}

async function expectAppError(promise, statusCode, messagePattern) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof AppError);
    assert.equal(error.statusCode, statusCode);
    assert.match(error.message, messagePattern);
    return true;
  });
}

test("reconciles a verified paid XPay session through the lifecycle helper", async () => {
  const harness = makeHarness();
  const result = await harness.service(ORDER_ID);

  assert.equal(harness.retrievalCalls, 1);
  assert.equal(harness.processCalls, 1);
  assert.equal(harness.transactionCalls, 1);
  assert.equal(harness.order.payment.status, "paid");
  assert.equal(harness.order.payment.xpayTransactionId, "pi_reconciliation_test");
  assert.equal(harness.order.orderStatus, "confirmed");
  assert.equal(harness.order.statusHistory.length, 1);
  assert.equal(harness.order.saveCalls, 1);
  assert.deepEqual(result, {
    paymentStatus: "paid",
    orderStatus: "confirmed",
    alreadyPaid: false,
    reconciled: true,
    requiresReview: false,
  });
});

test("rejects an unpaid XPay session without changing the order", async () => {
  const order = makeOrder();
  const harness = makeHarness({
    order,
    checkoutSession: makeCheckoutSession(order, {
      paymentStatus: "unpaid",
    }),
  });

  await expectAppError(harness.service(ORDER_ID), 409, /not confirmed/);
  assert.equal(order.payment.status, "pending");
  assert.equal(order.orderStatus, "pending");
  assert.equal(order.saveCalls, 0);
  assert.equal(harness.transactionCalls, 0);
});

test("rejects an incorrect returned session ID", async () => {
  const order = makeOrder();
  const harness = makeHarness({
    order,
    checkoutSession: makeCheckoutSession(order, { id: "cs_test_other" }),
  });

  await expectAppError(harness.service(ORDER_ID), 409, /session does not match/);
  assert.equal(order.payment.status, "pending");
});

test("rejects incorrect order metadata", async () => {
  const order = makeOrder();
  const harness = makeHarness({
    order,
    checkoutSession: makeCheckoutSession(order, {
      metadata: { orderId: "different-order", userId: USER_ID },
    }),
  });

  await expectAppError(harness.service(ORDER_ID), 409, /order metadata/);
  assert.equal(order.payment.status, "pending");
});

test("rejects incorrect user metadata", async () => {
  const order = makeOrder();
  const harness = makeHarness({
    order,
    checkoutSession: makeCheckoutSession(order, {
      metadata: { orderId: ORDER_ID, userId: "different-user" },
    }),
  });

  await expectAppError(harness.service(ORDER_ID), 409, /customer metadata/);
  assert.equal(order.payment.status, "pending");
});

test("rejects an incorrect amount", async () => {
  const order = makeOrder();
  const harness = makeHarness({
    order,
    checkoutSession: makeCheckoutSession(order, { amountTotal: 52399 }),
  });

  await expectAppError(harness.service(ORDER_ID), 409, /amount/);
  assert.equal(order.payment.status, "pending");
});

test("rejects an incorrect currency", async () => {
  const order = makeOrder();
  const harness = makeHarness({
    order,
    checkoutSession: makeCheckoutSession(order, { currency: "USD" }),
  });

  await expectAppError(harness.service(ORDER_ID), 409, /currency/);
  assert.equal(order.payment.status, "pending");
});

test("accepts provider-confirmed payment with no refunds", async () => {
  const order = makeOrder();
  const harness = makeHarness({ order });

  const result = await harness.service(ORDER_ID);
  assert.equal(result.paymentStatus, "paid");
  assert.equal(order.payment.status, "paid");
});

for (const [label, intentStatus, amountRefunded, refunded, refundStatus] of [
  ["full", "REFUNDED", 52400, true, "SUCCEEDED"],
  ["partial", "PARTIALLY_REFUNDED", 10000, false, "SUCCEEDED"],
]) {
  test(`rejects a provider-reported ${label} refund despite a paid checkout session`, async () => {
    const order = makeOrder();
    const session = makeCheckoutSession(order);
    session.paymentIntent.status = intentStatus;
    session.paymentIntent.charges[0].amountRefunded = amountRefunded;
    session.paymentIntent.charges[0].refunded = refunded;
    session.paymentIntent.charges[0].refunds = [{
      id: `re_${label}`,
      paymentIntentId: session.paymentIntent.id,
      chargeId: "ch_reconciliation_test",
      amount: amountRefunded,
      currency: "EGP",
      status: refundStatus,
    }];
    const harness = makeHarness({ order, checkoutSession: session });

    await expectAppError(harness.service(ORDER_ID), 409, /refund/);
    assert.equal(harness.processCalls, 0);
    assert.equal(order.payment.status, "pending");
    assert.equal(order.orderStatus, "pending");
    assert.equal(order.inventoryReleased, false);
    assert.equal(order.saveCalls, 0);
    assert.equal(harness.transactionCalls, 0);
  });
}

for (const [label, paymentIntent] of [
  ["missing PaymentIntent", null],
  ["missing charge list", { id: "pi_reconciliation_test", checkoutSessionId: SESSION_ID, status: "SUCCEEDED", amount: 52400, amountReceived: 52400, currency: "EGP" }],
  ["missing refund amount", { id: "pi_reconciliation_test", checkoutSessionId: SESSION_ID, status: "SUCCEEDED", amount: 52400, amountReceived: 52400, currency: "EGP", charges: [{ id: "ch_reconciliation_test", paymentIntentId: "pi_reconciliation_test", amount: 52400, amountCaptured: 52400, currency: "EGP", status: "SUCCEEDED", paid: true, captured: true, refunded: false, refunds: [] }] }],
  ["contradictory refund flag", { id: "pi_reconciliation_test", checkoutSessionId: SESSION_ID, status: "SUCCEEDED", amount: 52400, amountReceived: 52400, currency: "EGP", charges: [{ id: "ch_reconciliation_test", paymentIntentId: "pi_reconciliation_test", amount: 52400, amountCaptured: 52400, currency: "EGP", status: "SUCCEEDED", paid: true, captured: true, amountRefunded: 0, refunded: true, refunds: [] }] }],
]) {
  test(`fails closed on ${label}`, async () => {
    const order = makeOrder();
    const session = makeCheckoutSession(order, { paymentIntent });
    const harness = makeHarness({ order, checkoutSession: session });

    await expectAppError(harness.service(ORDER_ID), 409, /details|refund/);
    assert.equal(harness.processCalls, 0);
    assert.equal(order.payment.status, "pending");
    assert.equal(order.orderStatus, "pending");
    assert.equal(order.saveCalls, 0);
    assert.equal(harness.transactionCalls, 0);
  });
}

for (const [label, change] of [
  ["charge amount mismatch", (session) => { session.paymentIntent.charges[0].amount -= 1; }],
  ["charge currency mismatch", (session) => { session.paymentIntent.charges[0].currency = "USD"; }],
  ["charge linked to another intent", (session) => { session.paymentIntent.charges[0].paymentIntentId = "pi_other"; }],
  ["refund total contradicts refund records", (session) => { session.paymentIntent.charges[0].amountRefunded = 100; }],
]) {
  test(`fails closed on ${label}`, async () => {
    const order = makeOrder();
    const session = makeCheckoutSession(order);
    change(session);
    const harness = makeHarness({ order, checkoutSession: session });

    await expectAppError(harness.service(ORDER_ID), 409, /charge|refund/);
    assert.equal(harness.processCalls, 0);
    assert.equal(order.payment.status, "pending");
    assert.equal(order.orderStatus, "pending");
    assert.equal(order.saveCalls, 0);
    assert.equal(harness.transactionCalls, 0);
  });
}

test("rejects an order without a stored XPay session ID", async () => {
  const order = makeOrder({ payment: { xpayPaymentId: null } });
  const harness = makeHarness({ order });

  await expectAppError(harness.service(ORDER_ID), 409, /no XPay checkout session/);
  assert.equal(harness.retrievalCalls, 0);
  assert.equal(order.payment.status, "pending");
});

for (const status of ["pending", "failed"]) {
  test(`reconciles a verified session from eligible ${status} payment status`, async () => {
    const order = makeOrder({ payment: { status } });
    const harness = makeHarness({ order });

    const result = await harness.service(ORDER_ID);
    assert.equal(result.paymentStatus, "paid");
    assert.equal(harness.processCalls, 1);
    assert.equal(order.payment.status, "paid");
    assert.equal(order.saveCalls, 1);
  });
}

for (const status of ["refunded", "processing", "", undefined]) {
  test(`rejects ${String(status)} payment status before lifecycle processing`, async () => {
    const order = makeOrder({ payment: { status } });
    let stockChanges = 0;
    const harness = makeHarness({
      order,
      restoreStock: async () => { stockChanges += 1; },
    });

    await expectAppError(harness.service(ORDER_ID), 409, /reconcil|payment status/);
    assert.equal(harness.processCalls, 0);
    assert.equal(order.payment.status, status);
    assert.equal(order.orderStatus, "pending");
    assert.equal(order.saveCalls, 0);
    assert.equal(stockChanges, 0);
    assert.equal(harness.transactionCalls, 0);
  });
}

for (const status of ["refunded", "processing"]) {
  test(`webhook records ${status} payment for review without changing order or inventory`, async (t) => {
    const order = makeOrder({
      orderStatus: "pending",
      expiresAt: new Date(Date.now() - 60_000),
      payment: { status },
      items: [{
        base: { ingredientId: "507f1f77bcf86cd799439013", name: "base", quantity: 1 },
        quantity: 1,
      }],
    });
    const before = {
      status: order.payment.status,
      orderStatus: order.orderStatus,
      inventoryReleased: order.inventoryReleased,
      saveCalls: order.saveCalls,
    };
    const { response, eventRecords, inventoryWrites } = await deliverSignedWebhook(
      t,
      order,
      makeCheckoutSession(order),
      `evt_${status}`,
    );

    assert.equal(response.statusCode, 200);
    assert.equal(eventRecords[0].status, "requires_review");
    assert.equal(order.payment.status, before.status);
    assert.equal(order.orderStatus, before.orderStatus);
    assert.equal(order.inventoryReleased, before.inventoryReleased);
    assert.equal(order.saveCalls, before.saveCalls);
    assert.equal(inventoryWrites, 0);
  });
}

test("already-paid webhook preserves safe review behavior after provider validation", async (t) => {
  const order = makeOrder({
    orderStatus: "expired",
    inventoryReleased: true,
    payment: { status: "paid" },
  });
  const { response, eventRecords, inventoryWrites } = await deliverSignedWebhook(
    t,
    order,
    makeCheckoutSession(order),
    "evt_already_paid_valid_provider",
  );

  assert.equal(response.statusCode, 200);
  assert.equal(eventRecords[0].status, "requires_review");
  assert.equal(order.payment.status, "paid");
  assert.equal(order.orderStatus, "expired");
  assert.equal(order.payment.xpayCancellation.status, "requires_review");
  assert.equal(order.saveCalls, 1);
  assert.equal(inventoryWrites, 0);
});

for (const [label, providerSession] of invalidProviderSessions(
  makeOrder({ payment: { status: "paid" } }),
)) {
  test(`already-paid webhook records ${label} provider data for review without order or inventory mutation`, async (t) => {
    const order = makeOrder({
      orderStatus: "expired",
      inventoryReleased: true,
      payment: { status: "paid" },
    });
    const signedSession = makeCheckoutSession(order);
    const before = structuredClone({
      orderStatus: order.orderStatus,
      inventoryReleased: order.inventoryReleased,
      payment: order.payment,
      statusHistory: order.statusHistory,
      saveCalls: order.saveCalls,
    });
    const { response, eventRecords, inventoryWrites } = await deliverSignedWebhook(
      t,
      order,
      signedSession,
      `evt_already_paid_${label.replaceAll(" ", "_")}`,
      providerSession,
    );

    assert.equal(response.statusCode, 200);
    assert.equal(eventRecords[0].status, "requires_review");
    assert.deepEqual({
      orderStatus: order.orderStatus,
      inventoryReleased: order.inventoryReleased,
      payment: order.payment,
      statusHistory: order.statusHistory,
      saveCalls: order.saveCalls,
    }, before);
    assert.equal(inventoryWrites, 0);
  });
}

test("already-paid webhook lookup failure records review without order or inventory mutation", async (t) => {
  const order = makeOrder({
    orderStatus: "expired",
    inventoryReleased: true,
    payment: { status: "paid" },
  });
  const before = structuredClone({
    orderStatus: order.orderStatus,
    inventoryReleased: order.inventoryReleased,
    payment: order.payment,
    statusHistory: order.statusHistory,
    saveCalls: order.saveCalls,
  });
  const { response, eventRecords, inventoryWrites } = await deliverSignedWebhook(
    t,
    order,
    makeCheckoutSession(order),
    "evt_already_paid_lookup_failure",
    new Error("mock provider lookup failure"),
  );

  assert.equal(response.statusCode, 200);
  assert.equal(eventRecords[0].status, "requires_review");
  assert.deepEqual({
    orderStatus: order.orderStatus,
    inventoryReleased: order.inventoryReleased,
    payment: order.payment,
    statusHistory: order.statusHistory,
    saveCalls: order.saveCalls,
  }, before);
  assert.equal(inventoryWrites, 0);
});

for (const [label, intentStatus, refundedAmount] of [
  ["fully refunded", "REFUNDED", 52400],
  ["partially refunded", "PARTIALLY_REFUNDED", 5000],
]) {
  test(`webhook records ${label} provider state for review without order or inventory writes`, async (t) => {
    const order = makeOrder({
      expiresAt: new Date(Date.now() - 60_000),
      items: [{
        base: { ingredientId: "507f1f77bcf86cd799439013", name: "base", quantity: 1 },
        quantity: 1,
      }],
    });
    const session = makeCheckoutSession(order);
    session.paymentIntent.status = intentStatus;
    session.paymentIntent.charges[0].amountRefunded = refundedAmount;
    session.paymentIntent.charges[0].refunded = true;
    session.paymentIntent.charges[0].refunds = [{
      id: `re_webhook_${label.replaceAll(" ", "_")}`,
      paymentIntentId: session.paymentIntent.id,
      chargeId: "ch_reconciliation_test",
      amount: refundedAmount,
      currency: "EGP",
      status: "SUCCEEDED",
    }];

    const { response, eventRecords, inventoryWrites } = await deliverSignedWebhook(
      t,
      order,
      session,
      `evt_webhook_${label.replaceAll(" ", "_")}`,
    );
    assert.equal(response.statusCode, 200);
    assert.equal(eventRecords[0].status, "requires_review");
    assert.equal(order.payment.status, "pending");
    assert.equal(order.orderStatus, "pending");
    assert.equal(order.inventoryReleased, false);
    assert.equal(order.saveCalls, 0);
    assert.equal(inventoryWrites, 0);
  });
}

test("webhook refreshes provider state before processing a stale paid event", async (t) => {
  const order = makeOrder({
    expiresAt: new Date(Date.now() - 60_000),
    items: [{
      base: { ingredientId: "507f1f77bcf86cd799439013", name: "base", quantity: 1 },
      quantity: 1,
    }],
  });
  const signedSession = makeCheckoutSession(order);
  const currentProviderSession = makeCheckoutSession(order);
  currentProviderSession.paymentIntent.status = "REFUNDED";
  currentProviderSession.paymentIntent.charges[0].amountRefunded = 52400;
  currentProviderSession.paymentIntent.charges[0].refunded = true;
  currentProviderSession.paymentIntent.charges[0].refunds = [{
    id: "re_webhook_stale",
    paymentIntentId: currentProviderSession.paymentIntent.id,
    chargeId: "ch_reconciliation_test",
    amount: 52400,
    currency: "EGP",
    status: "SUCCEEDED",
  }];

  const { response, eventRecords, inventoryWrites } = await deliverSignedWebhook(
    t,
    order,
    signedSession,
    "evt_webhook_stale_paid",
    currentProviderSession,
  );
  assert.equal(response.statusCode, 200);
  assert.equal(eventRecords[0].status, "requires_review");
  assert.equal(order.payment.status, "pending");
  assert.equal(order.orderStatus, "pending");
  assert.equal(order.inventoryReleased, false);
  assert.equal(order.saveCalls, 0);
  assert.equal(inventoryWrites, 0);
});

test("webhook records provider lookup failure for review without order or inventory writes", async (t) => {
  const order = makeOrder({
    expiresAt: new Date(Date.now() - 60_000),
    items: [{
      base: { ingredientId: "507f1f77bcf86cd799439013", name: "base", quantity: 1 },
      quantity: 1,
    }],
  });
  const session = makeCheckoutSession(order);
  const { response, eventRecords, inventoryWrites } = await deliverSignedWebhook(
    t,
    order,
    session,
    "evt_webhook_lookup_failed",
    new Error("mock provider lookup failure"),
  );
  assert.equal(response.statusCode, 200);
  assert.equal(eventRecords[0].status, "requires_review");
  assert.match(eventRecords[0].reviewReason, /could not be verified/);
  assert.equal(order.payment.status, "pending");
  assert.equal(order.orderStatus, "pending");
  assert.equal(order.inventoryReleased, false);
  assert.equal(order.saveCalls, 0);
  assert.equal(inventoryWrites, 0);
});

test("expired paid order uses existing lifecycle review and inventory handling", async () => {
  const order = makeOrder({
    orderStatus: "pending",
    expiresAt: new Date(Date.now() - 60_000),
  });
  let stockRestoreCalls = 0;
  const harness = makeHarness({
    order,
    restoreStock: async (currentOrder) => {
      stockRestoreCalls += 1;
      currentOrder.inventoryReleased = true;
    },
  });

  const result = await harness.service(ORDER_ID);
  assert.equal(order.payment.status, "paid");
  assert.equal(order.orderStatus, "expired");
  assert.equal(order.payment.xpayCancellation.status, "requires_review");
  assert.equal(order.inventoryReleased, true);
  assert.equal(stockRestoreCalls, 1);
  assert.equal(result.requiresReview, true);
  assert.equal(order.lastSaveSession, harness.lastSession);
});

test("inventory restoration and order save receive the same transaction session", async () => {
  const order = makeOrder({ expiresAt: new Date(Date.now() - 60_000) });
  let restoreSession;
  const harness = makeHarness({
    order,
    restoreStock: async (currentOrder, session) => {
      restoreSession = session;
      currentOrder.inventoryReleased = true;
    },
  });

  await harness.service(ORDER_ID);
  assert.ok(restoreSession);
  assert.equal(restoreSession, harness.lastSession);
  assert.equal(order.lastSaveSession, harness.lastSession);
});

test("failed stock restoration rolls back persisted order and inventory state in transaction mock", async () => {
  const order = makeOrder({ expiresAt: new Date(Date.now() - 60_000) });
  let persistedOrderStatus = order.payment.status;
  let stock = 7;
  const startSession = async () => ({
    async withTransaction(callback) {
      const savedOrderStatus = persistedOrderStatus;
      const savedOrderState = structuredClone({
        payment: order.payment,
        orderStatus: order.orderStatus,
        inventoryReleased: order.inventoryReleased,
        statusHistory: order.statusHistory,
      });
      const savedStock = stock;
      try {
        await callback();
        persistedOrderStatus = order.payment.status;
      } catch (error) {
        Object.assign(order, savedOrderState);
        persistedOrderStatus = savedOrderStatus;
        stock = savedStock;
        throw error;
      }
    },
    async endSession() {},
  });
  const harness = makeHarness({
    order,
    startSession,
    restoreStock: async (_currentOrder, session) => {
      assert.ok(session);
      stock += 3;
      throw new Error("mock stock update failure");
    },
  });

  await assert.rejects(harness.service(ORDER_ID), /mock stock update failure/);
  assert.equal(persistedOrderStatus, "pending");
  assert.equal(order.payment.status, "pending");
  assert.equal(order.orderStatus, "pending");
  assert.equal(order.inventoryReleased, false);
  assert.equal(stock, 7);
  assert.equal(order.saveCalls, 0);
});

test("repeated expired-order reconciliation restores inventory only once", async () => {
  const order = makeOrder({ expiresAt: new Date(Date.now() - 60_000) });
  let restoredUnits = 0;
  const harness = makeHarness({
    order,
    restoreStock: async (currentOrder) => {
      if (!currentOrder.inventoryReleased) {
        restoredUnits += 3;
        currentOrder.inventoryReleased = true;
      }
    },
  });

  await harness.service(ORDER_ID);
  await harness.service(ORDER_ID);
  assert.equal(restoredUnits, 3);
  assert.equal(harness.processCalls, 1);
});

test("paid order with released inventory follows existing review handling", async () => {
  const order = makeOrder({
    orderStatus: "cancelled",
    inventoryReleased: true,
  });
  let stockRestoreCalls = 0;
  const harness = makeHarness({
    order,
    restoreStock: async () => { stockRestoreCalls += 1; },
  });

  const result = await harness.service(ORDER_ID);
  assert.equal(order.payment.status, "paid");
  assert.equal(order.orderStatus, "cancelled");
  assert.equal(order.payment.xpayCancellation.status, "requires_review");
  assert.equal(stockRestoreCalls, 0);
  assert.equal(result.requiresReview, true);
});

test("already-paid order is verified but not processed or saved again", async () => {
  const order = makeOrder({
    orderStatus: "confirmed",
    payment: { status: "paid" },
  });
  const harness = makeHarness({ order });

  const result = await harness.service(ORDER_ID);
  assert.equal(harness.retrievalCalls, 1);
  assert.equal(harness.processCalls, 0);
  assert.equal(order.payment.status, "paid");
  assert.equal(order.orderStatus, "confirmed");
  assert.equal(order.saveCalls, 0);
  assert.equal(result.alreadyPaid, true);
  assert.equal(result.reconciled, false);
});

test("already-paid ineligible order is marked for review without reprocessing payment", async () => {
  const order = makeOrder({
    orderStatus: "expired",
    inventoryReleased: true,
    payment: { status: "paid" },
  });
  const harness = makeHarness({ order });

  const result = await harness.service(ORDER_ID);
  assert.equal(harness.processCalls, 0);
  assert.equal(order.payment.status, "paid");
  assert.equal(order.orderStatus, "expired");
  assert.equal(order.payment.xpayCancellation.status, "requires_review");
  assert.equal(order.saveCalls, 1);
  assert.equal(result.alreadyPaid, true);
  assert.equal(result.requiresReview, true);
});

for (const [label, providerSession] of invalidProviderSessions(
  makeOrder({ payment: { status: "paid" } }),
)) {
  test(`already-paid reconciliation rejects ${label} provider data without mutation`, async () => {
    const order = makeOrder({
      orderStatus: "expired",
      inventoryReleased: true,
      payment: { status: "paid" },
    });
    const before = structuredClone({
      orderStatus: order.orderStatus,
      inventoryReleased: order.inventoryReleased,
      payment: order.payment,
      statusHistory: order.statusHistory,
      saveCalls: order.saveCalls,
    });
    let inventoryChanges = 0;
    const harness = makeHarness({
      order,
      checkoutSession: providerSession,
      restoreStock: async () => { inventoryChanges += 1; },
    });

    await expectAppError(harness.service(ORDER_ID), 409, /XPay|refund/);
    assert.deepEqual({
      orderStatus: order.orderStatus,
      inventoryReleased: order.inventoryReleased,
      payment: order.payment,
      statusHistory: order.statusHistory,
      saveCalls: order.saveCalls,
    }, before);
    assert.equal(harness.processCalls, 0);
    assert.equal(inventoryChanges, 0);
  });
}

test("already-paid reconciliation fails closed on provider lookup failure without mutation", async () => {
  const order = makeOrder({
    orderStatus: "expired",
    inventoryReleased: true,
    payment: { status: "paid" },
  });
  const before = structuredClone({
    orderStatus: order.orderStatus,
    inventoryReleased: order.inventoryReleased,
    payment: order.payment,
    statusHistory: order.statusHistory,
    saveCalls: order.saveCalls,
  });
  let inventoryChanges = 0;
  const harness = makeHarness({
    order,
    retrieveError: new Error("mock lookup failure"),
    restoreStock: async () => { inventoryChanges += 1; },
  });

  await expectAppError(harness.service(ORDER_ID), 502, /manual review/);
  assert.deepEqual({
    orderStatus: order.orderStatus,
    inventoryReleased: order.inventoryReleased,
    payment: order.payment,
    statusHistory: order.statusHistory,
    saveCalls: order.saveCalls,
  }, before);
  assert.equal(harness.transactionCalls, 0);
  assert.equal(inventoryChanges, 0);
});

test("repeated reconciliation does not process or confirm twice", async () => {
  const harness = makeHarness();

  const first = await harness.service(ORDER_ID);
  const second = await harness.service(ORDER_ID);

  assert.equal(first.reconciled, true);
  assert.equal(second.alreadyPaid, true);
  assert.equal(harness.processCalls, 1);
  assert.equal(harness.order.saveCalls, 1);
  assert.equal(harness.order.statusHistory.length, 1);
});

test("two simultaneous Admin reconciliations process payment once", async () => {
  let transactionTail = Promise.resolve();
  const startSession = async () => ({
    async withTransaction(callback) {
      const previous = transactionTail;
      let release;
      transactionTail = new Promise((resolve) => { release = resolve; });
      await previous;
      try {
        return await callback();
      } finally {
        release();
      }
    },
    async endSession() {},
  });
  const harness = makeHarness({ startSession });

  const results = await Promise.all([
    harness.service(ORDER_ID),
    harness.service(ORDER_ID),
  ]);

  assert.equal(results.filter((result) => result.reconciled).length, 1);
  assert.equal(results.filter((result) => result.alreadyPaid).length, 1);
  assert.equal(harness.processCalls, 1);
  assert.equal(harness.order.saveCalls, 1);
  assert.equal(harness.order.statusHistory.length, 1);
});

test("concurrent reconciliation and webhook processing commit payment once", async (t) => {
  const order = makeOrder();
  const eventRecords = new Map();
  const originalMethods = {
    startSession: mongoose.startSession,
    orderFindById: Order.findById,
    orderFindOne: Order.findOne,
    eventFindOne: PaymentWebhookEvent.findOne,
    eventCreate: PaymentWebhookEvent.create,
    webhookSecret: process.env.XPAY_WEBHOOK_SECRET,
    secretKey: process.env.XPAY_SECRET_KEY,
    fetch: global.fetch,
  };
  t.after(() => {
    mongoose.startSession = originalMethods.startSession;
    Order.findById = originalMethods.orderFindById;
    Order.findOne = originalMethods.orderFindOne;
    PaymentWebhookEvent.findOne = originalMethods.eventFindOne;
    PaymentWebhookEvent.create = originalMethods.eventCreate;
    global.fetch = originalMethods.fetch;
    if (originalMethods.webhookSecret === undefined)
      delete process.env.XPAY_WEBHOOK_SECRET;
    else process.env.XPAY_WEBHOOK_SECRET = originalMethods.webhookSecret;
    if (originalMethods.secretKey === undefined)
      delete process.env.XPAY_SECRET_KEY;
    else process.env.XPAY_SECRET_KEY = originalMethods.secretKey;
  });

  let transactionTail = Promise.resolve();
  mongoose.startSession = async () => ({
    async withTransaction(callback) {
      const previous = transactionTail;
      let release;
      transactionTail = new Promise((resolve) => { release = resolve; });
      await previous;
      try {
        return await callback();
      } finally {
        release();
      }
    },
    async endSession() {},
  });
  Order.findById = () => ({
    session: async () => order,
    then(resolve, reject) {
      return Promise.resolve(order).then(resolve, reject);
    },
  });
  Order.findOne = () => ({ session: async () => order });
  PaymentWebhookEvent.findOne = ({ eventId }) => ({
    session: async () => eventRecords.get(eventId) || null,
  });
  PaymentWebhookEvent.create = async ([event]) => {
    eventRecords.set(event.eventId, event);
  };
  process.env.XPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;

  const checkoutSession = makeCheckoutSession(order);
  process.env.XPAY_SECRET_KEY = "sk_test_concurrent_webhook_test_only";
  global.fetch = async () => ({
    ok: true,
    async text() { return JSON.stringify(checkoutSession); },
  });
  const reconcile = createXPayReconciliationService({
    mongooseInstance: mongoose,
    OrderModel: Order,
    retrieveSession: async () => checkoutSession,
    restoreStock: async () => {},
  });
  const event = {
    id: "evt_reconciliation_race",
    type: "checkout.session.completed",
    data: { object: checkoutSession },
  };
  const rawBody = Buffer.from(JSON.stringify(event));
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto
    .createHmac("sha256", WEBHOOK_SECRET)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]))
    .digest("hex");
  const webhookResponse = {
    statusCode: null,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
  };

  const [reconciliationResult] = await Promise.all([
    reconcile(ORDER_ID),
    handleXPayWebhook(
      {
        rawBody,
        headers: { "xpay-signature": `t=${timestamp},v1=${signature}` },
      },
      webhookResponse,
    ),
  ]);

  assert.equal(webhookResponse.statusCode, 200);
  assert.equal(order.payment.status, "paid");
  assert.equal(order.orderStatus, "confirmed");
  assert.equal(order.statusHistory.length, 1);
  assert.equal(order.saveCalls, 1);
  assert.equal(eventRecords.size, 1);
  assert.ok(
    reconciliationResult.alreadyPaid || reconciliationResult.reconciled,
  );
});

test("XPay payment/refund lookup failure returns a safe 502 and performs no transaction", async () => {
  const order = makeOrder();
  const harness = makeHarness({
    order,
    retrieveError: new Error("provider response with sensitive detail"),
  });

  await expectAppError(harness.service(ORDER_ID), 502, /Unable to verify payment/);
  assert.equal(order.payment.status, "pending");
  assert.equal(order.saveCalls, 0);
  assert.equal(harness.transactionCalls, 0);
});

test("reconciliation route requires authentication and the Admin role", () => {
  const layer = paymentRoutes.stack.find(
    (item) => item.route?.path === "/xpay/reconcile/:orderId",
  );
  assert.ok(layer);
  assert.equal(layer.route.methods.post, true);
  const handlers = layer.route.stack.map((item) => item.handle);
  assert.equal(handlers[0], protect);

  let customerError;
  handlers[1]({ user: { role: "customer" } }, {}, (error) => {
    customerError = error;
  });
  assert.equal(customerError.statusCode, 403);

  let adminError = "not-called";
  handlers[1]({ user: { role: "admin" } }, {}, (error) => {
    adminError = error;
  });
  assert.equal(adminError, undefined);
});

test("operational 503 messages are preserved while unexpected errors stay generic", () => {
  const makeResponse = () => ({
    statusCode: null,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
  });
  const expectedResponse = makeResponse();
  errorMiddleware(
    new AppError("Payment integration is pending.", 503),
    {},
    expectedResponse,
    () => {},
  );
  assert.equal(expectedResponse.statusCode, 503);
  assert.equal(expectedResponse.payload.message, "Payment integration is pending.");

  const operationalServerResponse = makeResponse();
  errorMiddleware(
    new AppError("Cannot restore stock for ingredient: private name", 500),
    {},
    operationalServerResponse,
    () => {},
  );
  assert.equal(operationalServerResponse.statusCode, 500);
  assert.equal(operationalServerResponse.payload.message, "Internal Server Error");
  assert.doesNotMatch(JSON.stringify(operationalServerResponse.payload), /private name/);

  const expectedClientResponse = makeResponse();
  errorMiddleware(new AppError("Invalid order state", 409), {}, expectedClientResponse, () => {});
  assert.equal(expectedClientResponse.statusCode, 409);
  assert.equal(expectedClientResponse.payload.message, "Invalid order state");

  const unexpectedResponse = makeResponse();
  const originalError = console.error;
  console.error = () => {};
  try {
    errorMiddleware(new Error("sensitive internal detail"), {}, unexpectedResponse, () => {});
  } finally {
    console.error = originalError;
  }
  assert.equal(unexpectedResponse.statusCode, 500);
  assert.equal(unexpectedResponse.payload.message, "Internal Server Error");
  assert.doesNotMatch(JSON.stringify(unexpectedResponse.payload), /sensitive internal detail/);
});
