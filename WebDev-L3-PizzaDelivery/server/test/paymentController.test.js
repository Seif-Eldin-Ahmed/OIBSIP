const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Order = require("../models/Order");
const Topping = require("../models/Topping");
const PaymentWebhookEvent = require("../models/PaymentWebhookEvent");
const { handleXPayWebhook } = require("../controllers/paymentController");
const { expireUnpaidOrders } = require("../services/orderExpirationService");

const secret = "whsec_unit_test_only";

function sign(rawBody, timestamp) {
  const digest = crypto
    .createHmac("sha256", secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]))
    .digest("hex");
  return `t=${timestamp},v1=${digest}`;
}

function responseRecorder() {
  return {
    statusCode: null,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
  };
}

test("late-payment webhook expires order, restores inventory once, deduplicates, and scheduler skips it", async (t) => {
  const originals = {
    secret: process.env.XPAY_WEBHOOK_SECRET,
    secretKey: process.env.XPAY_SECRET_KEY,
    fetch: global.fetch,
    startSession: mongoose.startSession,
    orderFindOne: Order.findOne,
    orderUpdateOne: Order.updateOne,
    toppingUpdateOne: Topping.updateOne,
    eventFindOne: PaymentWebhookEvent.findOne,
    eventCreate: PaymentWebhookEvent.create,
  };
  t.after(() => {
    if (originals.secret === undefined) delete process.env.XPAY_WEBHOOK_SECRET;
    else process.env.XPAY_WEBHOOK_SECRET = originals.secret;
    if (originals.secretKey === undefined) delete process.env.XPAY_SECRET_KEY;
    else process.env.XPAY_SECRET_KEY = originals.secretKey;
    global.fetch = originals.fetch;
    mongoose.startSession = originals.startSession;
    Order.findOne = originals.orderFindOne;
    Order.updateOne = originals.orderUpdateOne;
    Topping.updateOne = originals.toppingUpdateOne;
    PaymentWebhookEvent.findOne = originals.eventFindOne;
    PaymentWebhookEvent.create = originals.eventCreate;
  });

  process.env.XPAY_WEBHOOK_SECRET = secret;
  process.env.XPAY_SECRET_KEY = "sk_test_payment_controller_test_only";
  const userId = "507f1f77bcf86cd799439012";
  const ingredientId = "507f1f77bcf86cd799439013";
  const order = {
    _id: "507f1f77bcf86cd799439011",
    user: userId,
    orderStatus: "pending",
    expiresAt: new Date(Date.now() - 60_000),
    inventoryReleased: false,
    items: [
      {
        quantity: 1,
        base: { ingredientId, name: "Base", quantity: 1 },
        sauce: { ingredientId: "507f1f77bcf86cd799439014", name: "Sauce", quantity: 1 },
        cheese: { ingredientId: "507f1f77bcf86cd799439015", name: "Cheese", quantity: 1 },
        vegetables: [],
      },
    ],
    pricing: { totalPrice: 42 },
    statusHistory: [],
    payment: {
      method: "XPay",
      status: "pending",
      xpayPaymentId: "cs_test_late_payment",
      xpayCancellation: {
        status: "pending",
        attempts: 2,
        requestedAt: new Date(Date.now() - 120_000),
        lastAttemptAt: new Date(Date.now() - 60_000),
        nextRetryAt: null,
        lastError: null,
        reviewReason: null,
        completedAt: null,
      },
    },
    saveCalls: 0,
    async save() { this.saveCalls += 1; },
  };
  const events = new Map();
  let stockRestores = 0;
  let processedEventWrites = 0;
  let transactionCount = 0;

  mongoose.startSession = async () => ({
    async withTransaction(callback) { transactionCount += 1; return callback(); },
    async endSession() {},
  });
  Order.findOne = () => ({ session: async () => order });
  Order.updateOne = async (filter) => {
    if (filter.inventoryReleased !== false || order.inventoryReleased) {
      return { modifiedCount: 0 };
    }
    order.inventoryReleased = true;
    return { modifiedCount: 1 };
  };
  Topping.updateOne = async () => {
    stockRestores += 1;
    return { matchedCount: 1 };
  };
  PaymentWebhookEvent.findOne = ({ eventId }) => ({
    session: async () => events.get(eventId) || null,
  });
  PaymentWebhookEvent.create = async ([event]) => {
    events.set(event.eventId, event);
    processedEventWrites += 1;
  };

  const event = {
    id: "evt_late_test",
    type: "checkout.session.async_payment_succeeded",
    data: {
      object: {
        id: "cs_test_late_payment",
        status: "complete",
        paymentStatus: "paid",
        amountTotal: 4200,
        currency: "EGP",
        paymentIntentId: "pi_late_test",
        paymentIntent: {
          id: "pi_late_test",
          checkoutSessionId: "cs_test_late_payment",
          status: "SUCCEEDED",
          amount: 4200,
          amountReceived: 4200,
          currency: "EGP",
          charges: [{
            id: "ch_late_test",
            paymentIntentId: "pi_late_test",
            amount: 4200,
            amountCaptured: 4200,
            currency: "EGP",
            status: "SUCCEEDED",
            paid: true,
            captured: true,
            amountRefunded: 0,
            refunded: false,
            refunds: [],
          }],
        },
        metadata: { orderId: order._id, userId },
      },
    },
  };
  global.fetch = async () => ({
    ok: true,
    async text() { return JSON.stringify(event.data.object); },
  });
  const rawBody = Buffer.from(JSON.stringify(event));
  const timestamp = Math.floor(Date.now() / 1000);
  const request = {
    rawBody,
    headers: { "xpay-signature": sign(rawBody, timestamp) },
  };

  const firstResponse = responseRecorder();
  await handleXPayWebhook(request, firstResponse);
  assert.equal(firstResponse.statusCode, 200);
  assert.equal(order.payment.status, "paid");
  assert.equal(order.orderStatus, "expired");
  assert.equal(order.inventoryReleased, true);
  assert.equal(order.payment.xpayCancellation.status, "requires_review");
  assert.equal(order.payment.xpayTransactionId, "pi_late_test");
  assert.equal(stockRestores, 3);
  assert.equal(order.saveCalls, 1);
  assert.equal(processedEventWrites, 1);
  assert.equal(events.get(event.id).status, "requires_review");

  const duplicateResponse = responseRecorder();
  await handleXPayWebhook(request, duplicateResponse);
  assert.equal(duplicateResponse.statusCode, 200);
  assert.equal(stockRestores, 3);
  assert.equal(order.saveCalls, 1);
  assert.equal(processedEventWrites, 1);

  const expirationCandidates = [];
  const fakeOrderModel = {
    find(filter) {
      assert.equal(filter.orderStatus, "pending");
      assert.equal(filter["payment.status"].$ne, "paid");
      return {
        select() { return this; },
        async limit() {
          if (
            order.orderStatus === "pending" &&
            order.payment.status !== "paid" &&
            order.expiresAt <= filter.expiresAt.$lte &&
            order.inventoryReleased === false
          ) expirationCandidates.push(order._id);
          return expirationCandidates.map((_id) => ({ _id }));
        },
      };
    },
  };
  const expiredCount = await expireUnpaidOrders(
    new Date(),
    100,
    {
      OrderModel: fakeOrderModel,
      restoreStock: async () => { stockRestores += 100; },
      processCancellations: async () => 0,
      startSession: async () => { throw new Error("no transaction expected for paid order"); },
    },
  );
  assert.equal(expiredCount, 0);
  assert.deepEqual(expirationCandidates, []);
  assert.equal(stockRestores, 3);
  assert.equal(transactionCount, 2);
});

test("delayed webhook recovers an expired order only with provider capture time and available stock", async (t) => {
  const originals = {
    secret: process.env.XPAY_WEBHOOK_SECRET,
    secretKey: process.env.XPAY_SECRET_KEY,
    fetch: global.fetch,
    startSession: mongoose.startSession,
    orderFindOne: Order.findOne,
    orderUpdateOne: Order.updateOne,
    toppingUpdateOne: Topping.updateOne,
    eventFindOne: PaymentWebhookEvent.findOne,
    eventCreate: PaymentWebhookEvent.create,
  };
  t.after(() => {
    if (originals.secret === undefined) delete process.env.XPAY_WEBHOOK_SECRET;
    else process.env.XPAY_WEBHOOK_SECRET = originals.secret;
    if (originals.secretKey === undefined) delete process.env.XPAY_SECRET_KEY;
    else process.env.XPAY_SECRET_KEY = originals.secretKey;
    global.fetch = originals.fetch;
    mongoose.startSession = originals.startSession;
    Order.findOne = originals.orderFindOne;
    Order.updateOne = originals.orderUpdateOne;
    Topping.updateOne = originals.toppingUpdateOne;
    PaymentWebhookEvent.findOne = originals.eventFindOne;
    PaymentWebhookEvent.create = originals.eventCreate;
  });

  process.env.XPAY_WEBHOOK_SECRET = secret;
  process.env.XPAY_SECRET_KEY = "sk_test_payment_recovery_test_only";
  const userId = "507f1f77bcf86cd799439022";
  const orderId = "507f1f77bcf86cd799439021";
  const ingredientIds = [
    "507f1f77bcf86cd799439023",
    "507f1f77bcf86cd799439024",
    "507f1f77bcf86cd799439025",
  ];
  const stock = new Map(ingredientIds.map((id) => [id, 10]));
  const order = {
    _id: orderId,
    user: userId,
    orderStatus: "expired",
    expiresAt: new Date(Date.now() - 60_000),
    inventoryReleased: true,
    items: [{
      quantity: 1,
      base: { ingredientId: ingredientIds[0], name: "Base", quantity: 1 },
      sauce: { ingredientId: ingredientIds[1], name: "Sauce", quantity: 1 },
      cheese: { ingredientId: ingredientIds[2], name: "Cheese", quantity: 1 },
      vegetables: [],
    }],
    pricing: { totalPrice: 42 },
    statusHistory: [],
    payment: {
      method: "XPay",
      status: "pending",
      xpayPaymentId: "cs_test_recover_payment",
      xpayCancellation: { status: "not_requested", attempts: 0, nextRetryAt: null },
    },
    saveCalls: 0,
    async save() { this.saveCalls += 1; },
  };
  const events = new Map();
  let reservationClaims = 0;
  mongoose.startSession = async () => ({
    async withTransaction(callback) { return callback(); },
    async endSession() {},
  });
  Order.findOne = () => ({ session: async () => order });
  Order.updateOne = async (filter, update) => {
    if (filter.orderStatus !== order.orderStatus ||
        filter.inventoryReleased !== order.inventoryReleased) return { modifiedCount: 0 };
    if (filter.inventoryReleased === true) reservationClaims += 1;
    order.inventoryReleased = update.$set.inventoryReleased;
    return { modifiedCount: 1 };
  };
  Topping.updateOne = async (filter, update) => {
    const current = stock.get(filter._id);
    if (current < filter.stock.$gte) return { modifiedCount: 0 };
    stock.set(filter._id, current + update.$inc.stock);
    return { modifiedCount: 1 };
  };
  PaymentWebhookEvent.findOne = ({ eventId }) => ({ session: async () => events.get(eventId) || null });
  PaymentWebhookEvent.create = async ([event]) => { events.set(event.eventId, event); };

  const captureTime = new Date(Date.now() - 120_000).toISOString();
  const providerSession = {
    id: order.payment.xpayPaymentId,
    status: "complete",
    paymentStatus: "paid",
    amountTotal: 4200,
    currency: "EGP",
    paymentIntentId: "pi_recover_test",
    paymentIntent: {
      id: "pi_recover_test",
      checkoutSessionId: order.payment.xpayPaymentId,
      status: "SUCCEEDED",
      amount: 4200,
      amountReceived: 4200,
      currency: "EGP",
      charges: [{
        id: "ch_recover_test",
        paymentIntentId: "pi_recover_test",
        amount: 4200,
        amountCaptured: 4200,
        currency: "EGP",
        status: "SUCCEEDED",
        paid: true,
        captured: true,
        capturedAt: captureTime,
        amountRefunded: 0,
        refunded: false,
        refunds: [],
      }],
    },
    metadata: { orderId, userId },
  };
  global.fetch = async () => ({ ok: true, async text() { return JSON.stringify(providerSession); } });
  const event = {
    id: "evt_recover_test",
    type: "checkout.session.completed",
    data: { object: providerSession },
  };
  const rawBody = Buffer.from(JSON.stringify(event));
  const timestamp = Math.floor(Date.now() / 1000);
  const request = { rawBody, headers: { "xpay-signature": sign(rawBody, timestamp) } };

  const response = responseRecorder();
  await handleXPayWebhook(request, response);
  assert.equal(response.statusCode, 200);
  assert.equal(order.payment.status, "paid");
  assert.equal(order.orderStatus, "confirmed");
  assert.equal(order.inventoryReleased, false);
  assert.deepEqual([...stock.values()], [9, 9, 9]);
  assert.equal(reservationClaims, 1);

  const duplicate = responseRecorder();
  await handleXPayWebhook(request, duplicate);
  assert.equal(duplicate.statusCode, 200);
  assert.equal(reservationClaims, 1);
  assert.deepEqual([...stock.values()], [9, 9, 9]);
});
