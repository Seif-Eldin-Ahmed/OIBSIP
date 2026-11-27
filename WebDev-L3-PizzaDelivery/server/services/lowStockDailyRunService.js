const crypto = require("node:crypto");

const LowStockDailyRun = require("../models/LowStockDailyRun");
const { checkLowStock } = require("./lowStockService");

function getCairoRunDate(date = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError("A valid date is required");
  }

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts
      .filter(({ type }) => type !== "literal")
      .map(({ type, value }) => [type, value]),
  );

  return `${values.year}-${values.month}-${values.day}`;
}

function isDuplicateKeyError(error) {
  return error?.code === 11000 || error?.code === 11001;
}

async function acquireClaim(RunModel, runDate, ownerToken) {
  const failedClaim = await RunModel.findOneAndUpdate(
    { runDate, status: "failed" },
    { $set: { status: "running", ownerToken } },
    { new: true },
  );
  if (failedClaim) return true;

  try {
    await RunModel.create({ runDate, status: "running", ownerToken });
    return true;
  } catch (error) {
    if (isDuplicateKeyError(error)) return false;
    throw error;
  }
}

async function setClaimStatus(RunModel, runDate, ownerToken, status) {
  const result = await RunModel.updateOne(
    { runDate, ownerToken, status: "running" },
    { $set: { status } },
  );
  return result.modifiedCount === 1;
}

function logFailedClaimRelease() {
  try {
    console.error(
      "Could not mark the low-stock daily claim as failed; it may remain running.",
    );
  } catch {
    // Logging must not replace the original scan error.
  }
}

async function runDailyLowStock({
  now = new Date(),
  RunModel = LowStockDailyRun,
  scan = checkLowStock,
  createOwnerToken = () => crypto.randomBytes(32).toString("hex"),
} = {}) {
  const runDate = getCairoRunDate(now);
  const ownerToken = createOwnerToken();
  const acquired = await acquireClaim(RunModel, runDate, ownerToken);

  if (!acquired) {
    return { skipped: true, runDate };
  }

  try {
    const alertedCount = await scan();
    const markedSucceeded = await setClaimStatus(
      RunModel,
      runDate,
      ownerToken,
      "succeeded",
    );
    if (!markedSucceeded) {
      throw new Error("Low-stock daily claim ownership was lost");
    }
    return { skipped: false, runDate, alertedCount };
  } catch (error) {
    try {
      const markedFailed = await setClaimStatus(
        RunModel,
        runDate,
        ownerToken,
        "failed",
      );
      if (!markedFailed) logFailedClaimRelease();
    } catch {
      logFailedClaimRelease();
    }
    throw error;
  }
}

module.exports = { getCairoRunDate, runDailyLowStock };
