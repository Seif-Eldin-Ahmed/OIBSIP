const test = require("node:test");
const assert = require("node:assert/strict");

const {
  getCairoRunDate,
  runDailyLowStock,
} = require("../services/lowStockDailyRunService");

function createMemoryModel(initial = []) {
  const records = new Map(initial.map((record) => [record.runDate, { ...record }]));

  return {
    records,
    async findOneAndUpdate(filter, update) {
      const record = records.get(filter.runDate);
      if (!record || record.status !== filter.status) return null;
      Object.assign(record, update.$set);
      return { ...record };
    },
    async create(record) {
      if (records.has(record.runDate)) {
        const error = new Error("duplicate key");
        error.code = 11000;
        throw error;
      }
      records.set(record.runDate, { ...record });
      return { ...record };
    },
    async updateOne(filter, update) {
      const record = records.get(filter.runDate);
      if (
        !record ||
        record.ownerToken !== filter.ownerToken ||
        record.status !== filter.status
      ) {
        return { modifiedCount: 0 };
      }
      Object.assign(record, update.$set);
      return { modifiedCount: 1 };
    },
  };
}

const runAt = new Date("2027-01-15T07:00:00.000Z");

test("Cairo date uses Cairo midnight in standard and daylight offsets", () => {
  assert.equal(getCairoRunDate(new Date("2027-01-14T21:59:00.000Z")), "2027-01-14");
  assert.equal(getCairoRunDate(new Date("2027-01-14T22:00:00.000Z")), "2027-01-15");
  assert.equal(getCairoRunDate(new Date("2027-07-14T20:59:00.000Z")), "2027-07-14");
  assert.equal(getCairoRunDate(new Date("2027-07-14T21:00:00.000Z")), "2027-07-15");
});

test("concurrent requests acquire only one daily claim", async () => {
  const model = createMemoryModel();
  let scans = 0;
  let unblockScan;
  const scanGate = new Promise((resolve) => { unblockScan = resolve; });
  const scan = async () => {
    scans++;
    await scanGate;
    return 3;
  };

  const first = runDailyLowStock({ now: runAt, RunModel: model, scan });
  await new Promise((resolve) => setImmediate(resolve));
  const second = await runDailyLowStock({ now: runAt, RunModel: model, scan });
  unblockScan();
  const firstResult = await first;

  assert.equal(scans, 1);
  assert.equal(second.skipped, true);
  assert.equal(firstResult.alertedCount, 3);
  assert.equal(model.records.get("2027-01-15").status, "succeeded");
});

test("a successful execution skips a later same-day request", async () => {
  const model = createMemoryModel();
  let scans = 0;
  const first = await runDailyLowStock({
    now: runAt,
    RunModel: model,
    scan: async () => { scans++; return 2; },
  });
  const second = await runDailyLowStock({
    now: runAt,
    RunModel: model,
    scan: async () => { scans++; return 0; },
  });

  assert.equal(first.alertedCount, 2);
  assert.equal(second.skipped, true);
  assert.equal(scans, 1);
});

test("a failed execution can be retried and then succeeds", async () => {
  const model = createMemoryModel();
  await assert.rejects(
    runDailyLowStock({
      now: runAt,
      RunModel: model,
      scan: async () => { throw new Error("scan failed"); },
      createOwnerToken: () => "first-owner",
    }),
    /scan failed/,
  );
  assert.equal(model.records.get("2027-01-15").status, "failed");

  const result = await runDailyLowStock({
    now: runAt,
    RunModel: model,
    scan: async () => 1,
    createOwnerToken: () => "retry-owner",
  });
  assert.equal(result.skipped, false);
  assert.equal(model.records.get("2027-01-15").status, "succeeded");
  assert.equal(model.records.get("2027-01-15").ownerToken, "retry-owner");
});

test("claim release failure is logged safely without replacing the scan error", async (t) => {
  const model = createMemoryModel();
  const originalUpdateOne = model.updateOne;
  const scanError = new Error("original scan failure");
  const logged = [];
  const originalConsoleError = console.error;
  console.error = (...args) => logged.push(args.join(" "));
  t.after(() => { console.error = originalConsoleError; });
  model.updateOne = async (filter, update) => {
    if (update.$set.status === "failed") throw new Error("database error");
    return originalUpdateOne(filter, update);
  };

  await assert.rejects(
    runDailyLowStock({
      now: runAt,
      RunModel: model,
      scan: async () => { throw scanError; },
      createOwnerToken: () => "sensitive-owner-token",
    }),
    (error) => error === scanError,
  );

  assert.equal(logged.length, 1);
  assert.match(logged[0], /Could not mark the low-stock daily claim as failed/);
  assert.doesNotMatch(logged[0], /sensitive-owner-token|database error/);
  assert.equal(model.records.get("2027-01-15").status, "running");
});

test("running and succeeded claims remain blocked", async () => {
  for (const status of ["running", "succeeded"]) {
    const model = createMemoryModel([
      { runDate: "2027-01-15", status, ownerToken: "existing-owner" },
    ]);
    let scans = 0;
    const result = await runDailyLowStock({
      now: runAt,
      RunModel: model,
      scan: async () => { scans++; return 0; },
    });
    assert.equal(result.skipped, true);
    assert.equal(scans, 0);
    assert.equal(model.records.get("2027-01-15").status, status);
  }
});

test("an old owner cannot mark a claim after ownership changes", async () => {
  const model = createMemoryModel();
  await assert.rejects(
    runDailyLowStock({
      now: runAt,
      RunModel: model,
      createOwnerToken: () => "old-owner",
      scan: async () => {
        model.records.get("2027-01-15").ownerToken = "new-owner";
        return 1;
      },
    }),
    /ownership was lost/,
  );
  assert.equal(model.records.get("2027-01-15").status, "running");
  assert.equal(model.records.get("2027-01-15").ownerToken, "new-owner");
});
