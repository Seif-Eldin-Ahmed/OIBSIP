import assert from "node:assert/strict";
import test from "node:test";
import { filterOrdersByStatus } from "../src/utils/order-status.js";

const orders = [
  { _id: "expired-1", orderStatus: "expired" },
  { _id: "pending-1", orderStatus: "pending" },
  { _id: "delivered-1", orderStatus: "delivered" },
];

test("All returns every order", () => {
  assert.equal(filterOrdersByStatus(orders, ""), orders);
});

test("a selected status returns only matching orders", () => {
  assert.deepEqual(filterOrdersByStatus(orders, "expired"), [orders[0]]);
  assert.deepEqual(filterOrdersByStatus(orders, "pending"), [orders[1]]);
  assert.deepEqual(filterOrdersByStatus(orders, "delivered"), [orders[2]]);
});

test("status comparison ignores case and label separators", () => {
  assert.deepEqual(filterOrdersByStatus(orders, "EXPIRED"), [orders[0]]);
  assert.deepEqual(
    filterOrdersByStatus(
      [{ orderStatus: "out_for_delivery" }],
      "out-for-delivery",
    ),
    [{ orderStatus: "out_for_delivery" }],
  );
});
