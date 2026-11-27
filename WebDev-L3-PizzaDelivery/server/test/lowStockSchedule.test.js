const test = require("node:test");
const assert = require("node:assert/strict");
const { shouldRunLowStock } = require("../utils/lowStockSchedule");

test("low-stock schedule accepts the matching UTC trigger in Egypt standard time", () => {
  const cairoNineAm = new Date("2027-01-15T07:00:00.000Z");
  assert.equal(shouldRunLowStock(cairoNineAm, "0 7 * * *"), true);
  assert.equal(shouldRunLowStock(cairoNineAm, "0 6 * * *"), false);
});

test("low-stock schedule accepts the matching UTC trigger in Egypt daylight time", () => {
  const cairoNineAm = new Date("2027-07-15T06:00:00.000Z");
  assert.equal(shouldRunLowStock(cairoNineAm, "0 6 * * *"), true);
  assert.equal(shouldRunLowStock(cairoNineAm, "0 7 * * *"), false);
});

test("low-stock schedule skips before 09:00, outside the 09 hour, and invalid triggers", () => {
  assert.equal(shouldRunLowStock(new Date("2027-01-15T06:59:00.000Z"), "manual"), false);
  assert.equal(shouldRunLowStock(new Date("2027-01-15T08:00:00.000Z"), "manual"), false);
  assert.equal(shouldRunLowStock(new Date("2027-01-15T07:00:00.000Z"), "0 8 * * *"), false);
});
