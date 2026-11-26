const test = require("node:test");
const assert = require("node:assert/strict");
const Order = require("../models/Order");
const { getMyOrders } = require("../controllers/orderController");
const { ORDER_STATUSES } = require("../utils/orderLifecycle");

async function requestOrders(t, status) {
  let findFilter;
  let countFilter;
  let responseBody;
  let nextError;

  t.mock.method(Order, "find", (filter) => {
    findFilter = filter;
    return {
      sort(sort) {
        assert.deepEqual(sort, { createdAt: -1 });
        return this;
      },
      skip(skip) {
        assert.equal(skip, 0);
        return this;
      },
      async limit(limit) {
        assert.equal(limit, 10);
        return [];
      },
    };
  });
  t.mock.method(Order, "countDocuments", async (filter) => {
    countFilter = filter;
    return 0;
  });

  const response = {
    status(code) {
      assert.equal(code, 200);
      return this;
    },
    json(payload) {
      responseBody = payload;
      return this;
    },
  };

  await getMyOrders(
    {
      query: { page: "1", limit: "10", ...(status ? { status } : {}) },
      user: { _id: "customer-1" },
    },
    response,
    (error) => {
      nextError = error;
    },
  );

  assert.equal(nextError, undefined);
  assert.deepEqual(findFilter, {
    user: "customer-1",
    ...(status ? { orderStatus: status } : {}),
  });
  assert.deepEqual(countFilter, findFilter);
  assert.equal(responseBody.pagination.totalResults, 0);
  return responseBody;
}

test("customer order listing filters each supported status and All", async (t) => {
  for (const status of ["", ...ORDER_STATUSES]) {
    await t.test(status || "All", async (subtest) => {
      await requestOrders(subtest, status);
    });
  }
});

test("customer order listing rejects unsupported status filters", async (t) => {
  let findCalled = false;
  t.mock.method(Order, "find", () => {
    findCalled = true;
    return [];
  });

  let nextError;
  await getMyOrders(
    {
      query: { status: "unknown" },
      user: { _id: "customer-1" },
    },
    {},
    (error) => {
      nextError = error;
    },
  );

  assert.equal(nextError.statusCode, 400);
  assert.equal(findCalled, false);
});
