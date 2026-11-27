const cron = require("node-cron");
const { runDailyLowStock } = require("./lowStockDailyRunService");

function startLowStockScheduler() {
  const schedule =
    process.env.LOW_STOCK_CRON || "0 9 * * *";

  if (!cron.validate(schedule)) {
    throw new Error("Invalid LOW_STOCK_CRON expression");
  }

  cron.schedule(schedule, async () => {
    console.log("Starting scheduled low stock check...");

    try {
      const result = await runDailyLowStock();
      if (result.skipped) {
        console.log("Low-stock check already running or completed for today.");
      }
    } catch (error) {
      console.error(
        "Low stock check failed:",
        error.message,
      );
    }
  });

  console.log(`Low stock scheduler started: ${schedule}`);
}

module.exports = startLowStockScheduler;
