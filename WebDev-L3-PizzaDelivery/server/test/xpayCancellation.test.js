const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Order = require("../models/Order");

const {
  classifySession,
  createXPayCancellationProcessor,
  getCancellationFilter,
  RETRY_DELAYS,
  STALE_PENDING_MINUTES,
} = require("../services/orderExpirationService");

const NOW = new Date("2026-11-21T12:00:00.000Z");

function session(status, paymentStatus = "unpaid") {
  return { id: "cs_test_123", status, paymentStatus };
}

function makeFakeOrder(overrides = {}) {
  return {
    _id: "order-1",
    orderStatus: "cancelled",
    payment: {
      method: "XPay",
      status: "pending",
      xpayPaymentId: "cs_test_123",
      xpayCancellation: {
        status: "not_requested",
        attempts: 0,
        requestedAt: null,
        lastAttemptAt: null,
        nextRetryAt: null,
        lastError: null,
        reviewReason: null,
        completedAt: null,
      },
    },
    ...overrides,
  };
}

function fakeOrderModel(order) {
  return {
    async findOneAndUpdate(filter, update) {
      if (filter["payment.status"]?.$ne === "paid" && order.payment.status === "paid") return null;
      if (!["cancelled", "expired"].includes(order.orderStatus)) return null;
      if (order.payment.method !== "XPay" || !order.payment.xpayPaymentId) return null;
      const cancellation = order.payment.xpayCancellation;
      const status = cancellation.status;
      const retrieveOnly = !Array.isArray(update);
      const updateSet = retrieveOnly ? update.$set : update[0].$set;
      const now = updateSet["payment.xpayCancellation.lastAttemptAt"];
      const stale = new Date(now.getTime() - STALE_PENDING_MINUTES * 60 * 1000);
      const attemptsBelowLimit = cancellation.attempts < RETRY_DELAYS.length;
      const failedReady = status === "failed" && attemptsBelowLimit &&
        (!cancellation.nextRetryAt || cancellation.nextRetryAt <= now);
      const notRequestedReady = status === "not_requested" && attemptsBelowLimit;
      const legacyReady = !status && attemptsBelowLimit;
      const pendingStale = status === "pending" && cancellation.lastAttemptAt <= stale;
      const eligible = retrieveOnly
        ? pendingStale && cancellation.attempts >= RETRY_DELAYS.length
        : notRequestedReady || failedReady || legacyReady ||
          (pendingStale && attemptsBelowLimit);
      if (!eligible) return null;

      cancellation.status = "pending";
      if (!retrieveOnly) cancellation.attempts += 1;
      cancellation.requestedAt ||= NOW;
      cancellation.lastAttemptAt = now;
      cancellation.nextRetryAt = null;
      if (!retrieveOnly) {
        cancellation.lastError = null;
        cancellation.reviewReason = null;
      }
      return structuredClone(order);
    },
    async updateOne(filter, update) {
      const cancellation = order.payment.xpayCancellation;
      if (
        order.payment.status === "paid" ||
        cancellation.status !== filter["payment.xpayCancellation.status"] ||
        cancellation.attempts !== filter["payment.xpayCancellation.attempts"] ||
        cancellation.lastAttemptAt?.getTime() !== filter["payment.xpayCancellation.lastAttemptAt"]?.getTime() ||
        !["cancelled", "expired"].includes(order.orderStatus)
      ) return { modifiedCount: 0 };
      for (const [path, value] of Object.entries(update.$set)) {
        cancellation[path.split(".").at(-1)] = value;
      }
      return { modifiedCount: 1 };
    },
  };
}

function processorFor(order, expireSession, retrieveSession = async () => {}) {
  return createXPayCancellationProcessor({
    OrderModel: fakeOrderModel(order),
    expireSession,
    retrieveSession,
  });
}

test("session classification distinguishes expired, paid, complete, and open", () => {
  assert.equal(classifySession(session("expired"), true).status, "succeeded");
  assert.equal(classifySession(session("expired"), false).status, "not_required");
  assert.equal(classifySession(session("open", "paid"), true).status, "requires_review");
  assert.equal(classifySession(session("complete", "paid"), true).status, "requires_review");
  assert.equal(classifySession(session("complete", "unpaid"), true).status, "requires_review");
  assert.throws(() => classifySession(session("open"), true), /remains open/);
  assert.throws(() => classifySession(session("processing"), true), /unrecognized/);
  assert.throws(() => classifySession({ id: "cs_test_123", status: "expired" }, true), /incomplete/);
});

test("confirmed expiration succeeds and preserves the first request time", async () => {
  const order = makeFakeOrder();
  const process = processorFor(order, async () => session("expired"));
  assert.equal(await process(order._id, NOW), true);
  assert.equal(order.payment.xpayCancellation.status, "succeeded");
  assert.equal(order.payment.xpayCancellation.attempts, 1);
  assert.equal(order.payment.xpayCancellation.requestedAt.getTime(), NOW.getTime());
  assert.equal(order.payment.xpayCancellation.nextRetryAt, null);
});

test("409 retrieves session and treats already-expired as not required", async () => {
  const order = makeFakeOrder();
  const conflict = Object.assign(new Error("conflict"), { status: 409 });
  let retrieved = 0;
  const process = processorFor(
    order,
    async () => { throw conflict; },
    async () => { retrieved += 1; return session("expired"); },
  );
  assert.equal(await process(order._id, NOW), true);
  assert.equal(retrieved, 1);
  assert.equal(order.payment.xpayCancellation.status, "not_required");
});

test("409 retrieval of paid or complete-unpaid session stops retries for review", async (t) => {
  for (const checkout of [session("complete", "paid"), session("complete", "unpaid")]) {
    await t.test(`${checkout.status}/${checkout.paymentStatus}`, async () => {
      const order = makeFakeOrder();
      const process = processorFor(
        order,
        async () => { throw Object.assign(new Error("conflict"), { status: 409 }); },
        async () => checkout,
      );
      assert.equal(await process(order._id, NOW), true);
      assert.equal(order.payment.xpayCancellation.status, "requires_review");
      assert.equal(order.payment.xpayCancellation.nextRetryAt, null);
      assert.ok(order.payment.xpayCancellation.reviewReason);
    });
  }
});

test("open, unknown, and malformed states schedule a controlled retry", async (t) => {
  const cases = [
    ["open", session("open")],
    ["unknown", session("unknown")],
    ["malformed", { id: "cs_test_123", status: "expired" }],
  ];
  for (const [name, checkout] of cases) {
    await t.test(name, async () => {
      const order = makeFakeOrder();
      const process = processorFor(order, async () => checkout);
      assert.equal(await process(order._id, NOW), true);
      assert.equal(order.payment.xpayCancellation.status, "failed");
      assert.equal(order.payment.xpayCancellation.nextRetryAt.getTime(), NOW.getTime() + RETRY_DELAYS[0]);
    });
  }
});

test("retry schedule, stale pending recovery, and ineligible terminal states", () => {
  const filter = getCancellationFilter(NOW);
  assert.equal(filter["payment.status"].$ne, "paid");
  assert.equal(filter.$or[0].$and[0].$or[0]["payment.xpayCancellation.attempts"].$lt, RETRY_DELAYS.length);
  assert.equal(filter.$or[2].$and[1]["payment.xpayCancellation.lastAttemptAt"].$lte.getTime(), NOW.getTime() - STALE_PENDING_MINUTES * 60 * 1000);
  for (const status of ["succeeded", "not_required", "requires_review"]) {
    assert.equal(filter.$or.some((branch) => branch["payment.xpayCancellation.status"] === status), false);
  }
});

test("retry waits until its scheduled time and stale pending attempts recover", async (t) => {
  await t.test("retry timing", async () => {
    const order = makeFakeOrder();
    order.payment.xpayCancellation.status = "failed";
    order.payment.xpayCancellation.attempts = 1;
    order.payment.xpayCancellation.nextRetryAt = new Date(NOW.getTime() + RETRY_DELAYS[0]);
    let requests = 0;
    const process = processorFor(order, async () => { requests += 1; return session("expired"); });
    assert.equal(await process(order._id, NOW), false);
    assert.equal(requests, 0);
    assert.equal(await process(order._id, order.payment.xpayCancellation.nextRetryAt), true);
    assert.equal(requests, 1);
    assert.equal(order.payment.xpayCancellation.attempts, 2);
  });

  await t.test("stale pending recovery", async () => {
    const order = makeFakeOrder();
    order.payment.xpayCancellation.status = "pending";
    order.payment.xpayCancellation.attempts = 1;
    order.payment.xpayCancellation.lastAttemptAt = new Date(
      NOW.getTime() - (STALE_PENDING_MINUTES + 1) * 60 * 1000,
    );
    const process = processorFor(order, async () => session("expired"));
    assert.equal(await process(order._id, NOW), true);
    assert.equal(order.payment.xpayCancellation.attempts, 2);
    assert.equal(order.payment.xpayCancellation.status, "succeeded");
  });
});

test("paid orders never claim a cancellation attempt", async () => {
  const order = makeFakeOrder();
  order.payment.status = "paid";
  let requests = 0;
  const process = processorFor(order, async () => { requests += 1; return session("expired"); });
  assert.equal(await process(order._id, NOW), false);
  assert.equal(requests, 0);
  assert.equal(order.payment.xpayCancellation.attempts, 0);
});

test("simultaneous workers can claim only one attempt", async () => {
  const order = makeFakeOrder();
  const model = fakeOrderModel(order);
  let calls = 0;
  const process = createXPayCancellationProcessor({
    OrderModel: model,
    expireSession: async () => { calls += 1; await Promise.resolve(); return session("expired"); },
    retrieveSession: async () => session("expired"),
  });
  const results = await Promise.all([process(order._id, NOW), process(order._id, NOW)]);
  assert.deepEqual(results.sort(), [false, true]);
  assert.equal(calls, 1);
  assert.equal(order.payment.xpayCancellation.attempts, 1);
});

test("Mongoose accepts the cancellation claim update pipeline", async (t) => {
  const originalFindOneAndUpdate = Order.collection.findOneAndUpdate;
  const originalUpdateOne = Order.collection.updateOne;
  const id = new mongoose.Types.ObjectId();
  let claimFilter;
  let claimPipeline;
  let completionFilter;

  Order.collection.findOneAndUpdate = async (filter, update) => {
    claimFilter = filter;
    claimPipeline = update;
    return {
      _id: id,
      orderStatus: "cancelled",
      payment: {
        method: "XPay",
        status: "pending",
        xpayPaymentId: "cs_test_123",
        xpayCancellation: {
          status: "pending",
          attempts: 1,
          requestedAt: NOW,
          lastAttemptAt: NOW,
          nextRetryAt: null,
          lastError: null,
          reviewReason: null,
        },
      },
    };
  };
  Order.collection.updateOne = async (filter) => {
    completionFilter = filter;
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  };
  t.after(() => {
    Order.collection.findOneAndUpdate = originalFindOneAndUpdate;
    Order.collection.updateOne = originalUpdateOne;
  });

  const process = createXPayCancellationProcessor({
    OrderModel: Order,
    expireSession: async () => session("expired"),
  });

  assert.equal(await process(id, NOW), true);
  assert.equal(claimFilter._id.toString(), id.toString());
  assert.equal(Array.isArray(claimPipeline), true);
  assert.equal(claimPipeline[0].$set["payment.xpayCancellation.status"], "pending");
  assert.deepEqual(
    claimPipeline[0].$set["payment.xpayCancellation.attempts"],
    {
      $add: [
        { $ifNull: ["$payment.xpayCancellation.attempts", 0] },
        1,
      ],
    },
  );
  assert.equal(completionFilter["payment.xpayCancellation.attempts"], 1);
});

test("webhook review or paid state cannot be overwritten by cancellation result", async (t) => {
  await t.test("review state", async () => {
    const order = makeFakeOrder();
    const process = processorFor(order, async () => {
      order.payment.xpayCancellation.status = "requires_review";
      order.payment.xpayCancellation.reviewReason = "late payment webhook";
      return session("expired");
    });
    assert.equal(await process(order._id, NOW), false);
    assert.equal(order.payment.xpayCancellation.status, "requires_review");
    assert.equal(order.payment.xpayCancellation.reviewReason, "late payment webhook");
  });

  await t.test("paid state", async () => {
    const order = makeFakeOrder();
    const process = processorFor(order, async () => {
      order.payment.status = "paid";
      return session("expired");
    });
    assert.equal(await process(order._id, NOW), false);
    assert.equal(order.payment.xpayCancellation.status, "pending");
  });
});

test("conditional final update matching no order is not reported as processed", async () => {
  const order = makeFakeOrder();
  const model = fakeOrderModel(order);
  model.updateOne = async () => ({ modifiedCount: 0 });
  const process = createXPayCancellationProcessor({
    OrderModel: model,
    expireSession: async () => session("expired"),
    retrieveSession: async () => session("expired"),
  });
  assert.equal(await process(order._id, NOW), false);
});

test("exhausted failures have no next retry", async () => {
  const order = makeFakeOrder();
  order.payment.xpayCancellation.attempts = RETRY_DELAYS.length - 1;
  order.payment.xpayCancellation.status = "failed";
  order.payment.xpayCancellation.nextRetryAt = new Date(NOW.getTime() - 1);
  const process = processorFor(order, async () => { throw new Error("temporary failure"); });
  assert.equal(await process(order._id, NOW), true);
  assert.equal(order.payment.xpayCancellation.attempts, RETRY_DELAYS.length);
  assert.equal(order.payment.xpayCancellation.nextRetryAt, null);
  assert.ok(order.payment.xpayCancellation.lastError);
});

test("stale pending attempt at the limit reconciles by retrieval only", async () => {
  const schedulerFilter = getCancellationFilter(NOW, { includeExhaustedStale: true });
  assert.equal(
    schedulerFilter.$or.some((branch) =>
      branch["payment.xpayCancellation.status"] === "pending" &&
      branch["payment.xpayCancellation.attempts"]?.$gte === RETRY_DELAYS.length,
    ),
    true,
  );
  const order = makeFakeOrder();
  Object.assign(order.payment.xpayCancellation, {
    status: "pending",
    attempts: RETRY_DELAYS.length,
    lastAttemptAt: new Date(NOW.getTime() - (STALE_PENDING_MINUTES + 1) * 60 * 1000),
  });
  let expireCalls = 0;
  let retrieveCalls = 0;
  const process = processorFor(
    order,
    async () => { expireCalls += 1; return session("expired"); },
    async () => { retrieveCalls += 1; return session("expired"); },
  );
  assert.equal(await process(order._id, NOW), true);
  assert.equal(expireCalls, 0);
  assert.equal(retrieveCalls, 1);
  assert.equal(order.payment.xpayCancellation.attempts, RETRY_DELAYS.length);
  assert.equal(order.payment.xpayCancellation.status, "not_required");
  assert.equal(order.payment.xpayCancellation.nextRetryAt, null);
  assert.match(order.payment.xpayCancellation.lastError, /previous expiration request outcome/);
});

test("max-attempt stale retrieval classifies paid and complete-unpaid as review", async (t) => {
  for (const checkout of [session("open", "paid"), session("complete", "unpaid")]) {
    await t.test(`${checkout.status}/${checkout.paymentStatus}`, async () => {
      const order = makeOrderAtRetryLimit();
      let expireCalls = 0;
      const process = processorFor(
        order,
        async () => { expireCalls += 1; return session("expired"); },
        async () => checkout,
      );
      assert.equal(await process(order._id, NOW), true);
      assert.equal(expireCalls, 0);
      assert.equal(order.payment.xpayCancellation.status, "requires_review");
      assert.equal(order.payment.xpayCancellation.nextRetryAt, null);
      assert.ok(order.payment.xpayCancellation.reviewReason);
      assert.equal(order.payment.xpayCancellation.attempts, RETRY_DELAYS.length);
    });
  }
});

test("max-attempt stale open, unknown, and malformed states fail visibly without retry", async (t) => {
  const cases = [
    ["open", session("open")],
    ["unknown", session("processing")],
    ["malformed", { id: "cs_test_123", status: "expired" }],
  ];
  for (const [name, checkout] of cases) {
    await t.test(name, async () => {
      const order = makeOrderAtRetryLimit();
      let expireCalls = 0;
      const process = processorFor(
        order,
        async () => { expireCalls += 1; return session("expired"); },
        async () => checkout,
      );
      assert.equal(await process(order._id, NOW), true);
      assert.equal(expireCalls, 0);
      assert.equal(order.payment.xpayCancellation.status, "failed");
      assert.equal(order.payment.xpayCancellation.nextRetryAt, null);
      assert.ok(order.payment.xpayCancellation.lastError);
      assert.notEqual(order.payment.xpayCancellation.status, "succeeded");
      assert.equal(order.payment.xpayCancellation.attempts, RETRY_DELAYS.length);
    });
  }
});

test("max-attempt stale recovery cannot overwrite a webhook update during retrieval", async () => {
  const order = makeOrderAtRetryLimit();
  let expireCalls = 0;
  const process = processorFor(
    order,
    async () => { expireCalls += 1; return session("expired"); },
    async () => {
      order.payment.status = "paid";
      order.payment.xpayCancellation.status = "requires_review";
      order.payment.xpayCancellation.reviewReason = "late payment webhook";
      return session("expired");
    },
  );
  assert.equal(await process(order._id, NOW), false);
  assert.equal(expireCalls, 0);
  assert.equal(order.payment.xpayCancellation.status, "requires_review");
  assert.equal(order.payment.xpayCancellation.reviewReason, "late payment webhook");
  assert.equal(order.payment.xpayCancellation.attempts, RETRY_DELAYS.length);
});

test("a stale claim cannot increment beyond the configured attempt maximum", async () => {
  const order = makeOrderAtRetryLimit();
  order.payment.xpayCancellation.attempts -= 1;
  order.payment.xpayCancellation.lastAttemptAt = new Date(
    NOW.getTime() - (STALE_PENDING_MINUTES + 1) * 60 * 1000,
  );
  let expireCalls = 0;
  const process = processorFor(order, async () => {
    expireCalls += 1;
    return session("open");
  });
  assert.equal(await process(order._id, NOW), true);
  assert.equal(order.payment.xpayCancellation.attempts, RETRY_DELAYS.length);
  assert.equal(expireCalls, 1);
  order.payment.xpayCancellation.status = "pending";
  order.payment.xpayCancellation.lastAttemptAt = new Date(
    NOW.getTime() - (STALE_PENDING_MINUTES + 1) * 60 * 1000,
  );
  const retrievalOnly = processorFor(
    order,
    async () => { expireCalls += 1; return session("expired"); },
    async () => session("expired"),
  );
  assert.equal(await retrievalOnly(order._id, NOW), true);
  assert.equal(order.payment.xpayCancellation.attempts, RETRY_DELAYS.length);
  assert.equal(expireCalls, 1);
});

function makeOrderAtRetryLimit() {
  const order = makeFakeOrder();
  Object.assign(order.payment.xpayCancellation, {
    status: "pending",
    attempts: RETRY_DELAYS.length,
    lastAttemptAt: new Date(NOW.getTime() - (STALE_PENDING_MINUTES + 1) * 60 * 1000),
  });
  return order;
}
