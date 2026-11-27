const test = require("node:test");
const assert = require("node:assert/strict");

test("local cron delegates to the daily-run service", async (t) => {
  const cron = require("node-cron");
  const servicePath = require.resolve("../services/lowStockDailyRunService");
  const schedulerPath = require.resolve("../services/lowStockScheduler");
  const originalSchedule = cron.schedule;
  const originalValidate = cron.validate;
  const originalService = require(servicePath);
  let scheduledCallback;
  let calls = 0;

  cron.validate = () => true;
  cron.schedule = (expression, callback) => {
    assert.equal(expression, "17 4 * * *");
    scheduledCallback = callback;
  };
  require.cache[servicePath].exports = {
    runDailyLowStock: async () => { calls++; return { skipped: true }; },
  };
  delete require.cache[schedulerPath];

  t.after(() => {
    cron.schedule = originalSchedule;
    cron.validate = originalValidate;
    require.cache[servicePath].exports = originalService;
    delete require.cache[schedulerPath];
    delete process.env.LOW_STOCK_CRON;
  });

  process.env.LOW_STOCK_CRON = "17 4 * * *";
  require(schedulerPath)();
  await scheduledCallback();
  assert.equal(calls, 1);
});

test("scheduler route reports a daily skip and preserves service failures", async (t) => {
  const express = require("express");
  const servicePath = require.resolve("../services/lowStockDailyRunService");
  const routePath = require.resolve("../routes/schedulerRoutes");
  const originalService = require(servicePath);
  const originalDate = global.Date;
  const originalSecret = process.env.SCHEDULER_SECRET;
  require("../services/orderExpirationService");
  const responses = [
    { skipped: false, alertedCount: 2 },
    { skipped: true, runDate: "2027-01-15" },
    new Error("internal failure"),
  ];

  global.Date = class FrozenDate extends originalDate {
    constructor(...args) {
      super(...(args.length ? args : ["2027-01-15T07:00:00.000Z"]));
    }
  };
  process.env.SCHEDULER_SECRET = "test-scheduler-secret";
  require.cache[servicePath].exports = {
    runDailyLowStock: async () => {
      const next = responses.shift();
      if (next instanceof Error) throw next;
      return next;
    },
  };
  delete require.cache[routePath];

  const app = express();
  app.use("/api/scheduler", require(routePath));
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    global.Date = originalDate;
    if (originalSecret === undefined) delete process.env.SCHEDULER_SECRET;
    else process.env.SCHEDULER_SECRET = originalSecret;
    require.cache[servicePath].exports = originalService;
    delete require.cache[routePath];
  });
  await new Promise((resolve) => server.once("listening", resolve));

  const address = server.address();
  const send = () => fetch(`http://127.0.0.1:${address.port}/api/scheduler/low-stock`, {
    method: "POST",
    headers: { authorization: "Bearer test-scheduler-secret" },
  });

  const success = await send();
  assert.equal(success.status, 200);
  assert.deepEqual(await success.json(), { success: true, alertedCount: 2 });

  const skipped = await send();
  assert.equal(skipped.status, 200);
  assert.equal((await skipped.json()).skipped, true);

  const failure = await send();
  assert.equal(failure.status, 500);
  assert.deepEqual(await failure.json(), {
    success: false,
    message: "Low-stock check failed",
  });
});
