const test = require("node:test");
const assert = require("node:assert/strict");
const {
  recordSuccessfulXPayPayment,
  processSuccessfulXPayPayment,
} = require("../utils/paymentLifecycle");
const Order = require("../models/Order");

const now = new Date("2026-11-21T12:00:00.000Z");

function successfulSession() {
  return {
    id: "cs_1",
    paymentStatus: "paid",
    paymentIntentId: "pi_1",
    amountTotal: 52400,
    currency: "EGP",
    paymentIntent: {
      id: "pi_1",
      checkoutSessionId: "cs_1",
      status: "SUCCEEDED",
      amount: 52400,
      amountReceived: 52400,
      currency: "EGP",
      charges: [{
        id: "ch_1",
        paymentIntentId: "pi_1",
        amount: 52400,
        amountCaptured: 52400,
        currency: "EGP",
        status: "SUCCEEDED",
        paid: true,
        captured: true,
        amountRefunded: 0,
        refunded: false,
        refunds: [],
      }],
    },
  };
}

function order(overrides = {}) {
  return {
    orderStatus: "pending",
    inventoryReleased: false,
    expiresAt: new Date(now.getTime() + 60_000),
    statusHistory: [],
    pricing: { totalPrice: 524 },
    payment: {
      method: "XPay",
      status: "pending",
      xpayPaymentId: "cs_1",
      xpayCancellation: {
        status: "not_requested",
        reviewReason: null,
        nextRetryAt: null,
        attempts: 2,
      },
    },
    ...overrides,
  };
}

test("valid payment confirms a pending, reserved, unexpired order", () => {
  const current = order();
  const result = recordSuccessfulXPayPayment(current, successfulSession(), now);
  assert.equal(result.confirmed, true);
  assert.equal(current.payment.status, "paid");
  assert.equal(current.orderStatus, "confirmed");
  assert.equal(current.payment.xpayTransactionId, "pi_1");
  assert.equal(current.statusHistory.length, 1);
  assert.equal(current.inventoryReleased, false);
});

test("late payment for cancelled and expired orders records payment and requires review", async (t) => {
  for (const orderStatus of ["cancelled", "expired"]) {
    await t.test(orderStatus, () => {
      const current = order({ orderStatus, inventoryReleased: true });
      const inventoryBefore = current.inventoryReleased;
      const session = successfulSession();
      session.paymentIntent.id = "pi_late";
      session.paymentIntentId = "pi_late";
      session.paymentIntent.checkoutSessionId = session.id;
      session.paymentIntent.charges[0].paymentIntentId = "pi_late";
      const result = recordSuccessfulXPayPayment(current, session, now);
      assert.equal(result.confirmed, false);
      assert.equal(result.requiresReview, true);
      assert.equal(current.payment.status, "paid");
      assert.equal(current.orderStatus, orderStatus);
      assert.equal(current.payment.xpayCancellation.status, "requires_review");
      assert.equal(current.payment.xpayCancellation.attempts, 2);
      assert.equal(current.payment.xpayCancellation.nextRetryAt, null);
      assert.equal(current.inventoryReleased, inventoryBefore);
      assert.equal(current.statusHistory.length, 0);
    });
  }
});

test("payment on already released pending order is not confirmed", () => {
  const current = order({ inventoryReleased: true });
  const result = recordSuccessfulXPayPayment(current, successfulSession(), now);
  assert.equal(result.requiresReview, true);
  assert.equal(current.payment.status, "paid");
  assert.equal(current.orderStatus, "pending");
  assert.equal(current.payment.xpayCancellation.status, "requires_review");
});

test("payment received after expiresAt expires pending order and requests one inventory restoration", async () => {
  const current = order({ expiresAt: new Date(now.getTime() - 1) });
  let restoreCalls = 0;
  const transaction = { id: "transaction-session" };
  const result = await processSuccessfulXPayPayment(
    current,
    successfulSession(),
    {
      now,
      session: transaction,
      restoreOrderStock: async (targetOrder, session) => {
        restoreCalls += 1;
        assert.equal(targetOrder, current);
        assert.equal(session, transaction);
        targetOrder.inventoryReleased = true;
      },
    },
  );

  assert.equal(current.payment.status, "paid");
  assert.equal(current.orderStatus, "expired");
  assert.equal(current.inventoryReleased, true);
  assert.equal(current.payment.xpayCancellation.status, "requires_review");
  assert.match(current.payment.xpayCancellation.reviewReason, /expiration time/);
  assert.equal(result.confirmed, false);
  assert.equal(restoreCalls, 1);
  assert.deepEqual(current.statusHistory.map((entry) => entry.status), ["expired"]);
});

test("expired payment with already released inventory never restores inventory again", async () => {
  const current = order({
    orderStatus: "expired",
    inventoryReleased: true,
    expiresAt: new Date(now.getTime() - 1),
  });
  let restoreCalls = 0;
  const result = await processSuccessfulXPayPayment(
    current,
    successfulSession(),
    { restoreOrderStock: async () => { restoreCalls += 1; } },
  );
  assert.equal(result.restoreInventory, false);
  assert.equal(current.payment.status, "paid");
  assert.equal(current.orderStatus, "expired");
  assert.equal(current.payment.xpayCancellation.status, "requires_review");
  assert.equal(restoreCalls, 0);
});

test("already-paid duplicate processing does not restore inventory twice", async () => {
  const current = order({
    orderStatus: "expired",
    inventoryReleased: true,
    payment: {
      method: "XPay",
      status: "paid",
      xpayCancellation: { status: "requires_review", reviewReason: "late", attempts: 1 },
    },
  });
  let restoreCalls = 0;
  const result = await processSuccessfulXPayPayment(
    current,
    {},
    { restoreOrderStock: async () => { restoreCalls += 1; } },
  );
  assert.equal(result.alreadyPaid, true);
  assert.equal(restoreCalls, 0);
});

test("already recorded payment is idempotent and leaves cancellation history intact", () => {
  const current = order({
    orderStatus: "cancelled",
    payment: {
      method: "XPay",
      status: "paid",
      xpayCancellation: { status: "requires_review", reviewReason: "manual review", attempts: 3 },
    },
  });
  const result = recordSuccessfulXPayPayment(current, {}, now);
  assert.equal(result.alreadyPaid, true);
  assert.equal(result.requiresReview, true);
  assert.equal(current.payment.xpayCancellation.reviewReason, "manual review");
});

for (const status of ["refunded", "processing", ""]) {
  test(`shared lifecycle rejects ${status || "empty"} status without mutation`, async () => {
    const current = order({ payment: { status } });
    let inventoryChanges = 0;
    const before = structuredClone(current);

    await assert.rejects(
      processSuccessfulXPayPayment(current, successfulSession(), {
        restoreOrderStock: async () => { inventoryChanges += 1; },
      }),
      /Refunded XPay payments|payment status/,
    );

    assert.deepEqual(current, before);
    assert.equal(inventoryChanges, 0);
  });
}

test("cancellation schema accepts review states and defaults legacy payments", () => {
  const cancellationSchema = Order.schema
    .path("payment")
    .schema.path("xpayCancellation").schema;
  assert.deepEqual(
    cancellationSchema.path("status").enumValues,
    ["not_requested", "pending", "succeeded", "failed", "not_required", "requires_review"],
  );
  assert.equal(cancellationSchema.path("reviewReason").options.maxlength, 500);
  const legacyStyleOrder = new Order({
    user: "507f1f77bcf86cd799439011",
    items: [],
    payment: { method: "XPay", status: "pending", xpayPaymentId: "cs_test_123" },
  });
  assert.equal(legacyStyleOrder.payment.xpayCancellation.status, "not_requested");
  assert.equal(legacyStyleOrder.payment.xpayCancellation.attempts, 0);
});
