const test = require("node:test");
const assert = require("node:assert/strict");
const {
  assertXPayProviderPaymentIsValid,
  recordSuccessfulXPayPayment,
  processSuccessfulXPayPayment,
} = require("../utils/paymentLifecycle");
const Order = require("../models/Order");

const now = new Date("2026-11-21T12:00:00.000Z");

function successfulSession(capturedAt = new Date(now.getTime() - 120_000).toISOString()) {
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
        capturedAt,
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
      session.paymentIntent.charges[0].capturedAt = new Date(now.getTime() + 120_000).toISOString();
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
    successfulSession(now.toISOString()),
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
    successfulSession(now.toISOString()),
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

test("provider capture before expiry permits a delayed expired-order recovery when inventory can be reserved", async () => {
  const current = order({ orderStatus: "expired", inventoryReleased: true, expiresAt: new Date(now.getTime() - 60_000) });
  let reserveCalls = 0;
  const result = await processSuccessfulXPayPayment(current, successfulSession(), {
    now,
    reserveExpiredOrderStock: async (target, session) => {
      reserveCalls += 1;
      target.inventoryReleased = false;
      assert.equal(session, undefined);
      return true;
    },
  });
  assert.equal(result.recovered, true);
  assert.equal(current.orderStatus, "confirmed");
  assert.equal(current.payment.status, "paid");
  assert.equal(current.inventoryReleased, false);
  assert.equal(current.payment.xpayCancellation.status, "not_requested");
  assert.equal(reserveCalls, 1);
});

test("strict capture timestamp validation rejects impossible dates, times, offsets, and leap seconds", () => {
  const invalidTimestamps = [
    "2026-02-30T11:00:00Z",
    "2025-02-29T11:00:00Z",
    "2026-11-21T24:00:00Z",
    "2026-11-21T11:60:00Z",
    "2026-11-21T11:00:60Z",
    "2026-11-21T11:00:00+24:00",
    "2026-11-21T11:00:00-00:60",
    "2026-11-21T11:00:00-00:00",
    "2026-11-21T11:00:00+01:60",
    "0000-01-01T00:00:00Z",
  ];

  for (const capturedAt of invalidTimestamps) {
    assert.equal(
      assertXPayProviderPaymentIsValid(order(), successfulSession(capturedAt)),
      null,
      `${capturedAt} must not yield capture-time proof`,
    );
    const current = order();
    const result = recordSuccessfulXPayPayment(current, successfulSession(capturedAt), now);
    assert.equal(result.requiresReview, true, `${capturedAt} must require review`);
    assert.equal(current.payment.status, "paid");
    assert.equal(current.orderStatus, "pending");
  }
});

test("unknown-offset and year-zero timestamps cannot recover expired orders", async () => {
  for (const capturedAt of [
    "2026-11-21T11:00:00-00:00",
    "0000-01-01T00:00:00Z",
  ]) {
    const current = order({
      orderStatus: "expired",
      inventoryReleased: true,
      expiresAt: new Date(now.getTime() - 60_000),
    });
    let reserveCalls = 0;
    const result = await processSuccessfulXPayPayment(
      current,
      successfulSession(capturedAt),
      {
        now,
        reserveExpiredOrderStock: async () => {
          reserveCalls += 1;
          return true;
        },
      },
    );

    assert.equal(result.requiresReview, true);
    assert.equal(current.payment.status, "paid");
    assert.equal(current.payment.xpayCancellation.status, "requires_review");
    assert.equal(current.orderStatus, "expired");
    assert.equal(current.inventoryReleased, true);
    assert.equal(reserveCalls, 0);
  }
});

test("valid leap-year capture date authorizes confirmation before expiry", () => {
  const leapNow = new Date("2024-02-29T12:00:00.000Z");
  const current = order({
    expiresAt: new Date("2024-03-01T00:00:00.000Z"),
  });
  const result = recordSuccessfulXPayPayment(
    current,
    successfulSession("2024-02-29T11:59:59.999Z"),
    leapNow,
  );
  assert.equal(result.confirmed, true);
  assert.equal(current.orderStatus, "confirmed");
});

test("positive and negative RFC 3339 offsets compare as the same instant", async (t) => {
  for (const capturedAt of [
    "2026-11-21T15:00:00+03:00",
    "2026-11-21T07:00:00-05:00",
  ]) {
    await t.test(capturedAt, () => {
      const current = order({ expiresAt: new Date("2026-11-21T12:00:01.000Z") });
      const result = recordSuccessfulXPayPayment(
        current,
        successfulSession(capturedAt),
        now,
      );
      assert.equal(result.confirmed, true);
      assert.equal(current.orderStatus, "confirmed");
    });
  }
});

test("future capture timestamp on a pending order is paid but not confirmed", () => {
  const current = order({ expiresAt: new Date(now.getTime() + 10 * 60_000) });
  const result = recordSuccessfulXPayPayment(
    current,
    successfulSession(new Date(now.getTime() + 1).toISOString()),
    now,
  );
  assert.equal(result.confirmed, false);
  assert.equal(result.requiresReview, true);
  assert.equal(current.payment.status, "paid");
  assert.equal(current.orderStatus, "pending");
  assert.equal(current.payment.xpayCancellation.status, "requires_review");
});

test("future capture timestamp on an expired order cannot recover inventory", async () => {
  const current = order({
    orderStatus: "expired",
    inventoryReleased: true,
    expiresAt: new Date(now.getTime() - 60_000),
  });
  let reserveCalls = 0;
  const result = await processSuccessfulXPayPayment(
    current,
    successfulSession(new Date(now.getTime() + 1).toISOString()),
    {
      now,
      reserveExpiredOrderStock: async () => { reserveCalls += 1; return true; },
    },
  );
  assert.equal(result.requiresReview, true);
  assert.equal(current.payment.status, "paid");
  assert.equal(current.orderStatus, "expired");
  assert.equal(current.inventoryReleased, true);
  assert.equal(reserveCalls, 0);
});

test("pre-expiry payment with unavailable inventory stays expired and requires review", async () => {
  const current = order({ orderStatus: "expired", inventoryReleased: true, expiresAt: new Date(now.getTime() - 60_000) });
  const result = await processSuccessfulXPayPayment(current, successfulSession(), {
    now,
    reserveExpiredOrderStock: async () => false,
  });
  assert.equal(result.requiresReview, true);
  assert.equal(current.orderStatus, "expired");
  assert.equal(current.inventoryReleased, true);
  assert.equal(current.payment.xpayCancellation.status, "requires_review");
});

test("capture after expiry and missing or unreliable capture time remain under review", async (t) => {
  for (const [label, timestamp] of [
    ["after expiry", new Date(now.getTime()).toISOString()],
    ["missing", null],
    ["unreliable", "2026-11-21T12:00:00"],
  ]) {
    await t.test(label, async () => {
      const current = order({ orderStatus: "expired", inventoryReleased: true, expiresAt: new Date(now.getTime() - 60_000) });
      let reserveCalls = 0;
      const session = successfulSession(timestamp);
      const result = await processSuccessfulXPayPayment(current, session, {
        now,
        reserveExpiredOrderStock: async () => { reserveCalls += 1; return true; },
      });
      assert.equal(result.requiresReview, true);
      assert.equal(current.orderStatus, "expired");
      assert.equal(current.inventoryReleased, true);
      assert.equal(reserveCalls, 0);
    });
  }
});

test("a failed atomic recovery claim prevents confirmation", async () => {
  const current = order({ orderStatus: "expired", inventoryReleased: true, expiresAt: new Date(now.getTime() - 60_000) });
  const result = await processSuccessfulXPayPayment(current, successfulSession(), {
    now,
    reserveExpiredOrderStock: async () => false,
  });
  assert.equal(result.confirmed, false);
  assert.equal(current.orderStatus, "expired");
  assert.equal(current.inventoryReleased, true);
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
