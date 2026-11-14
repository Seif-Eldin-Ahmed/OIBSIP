const cron = require("node-cron");
const { expireUnpaidOrders } = require("./orderExpirationService");

function startOrderExpirationScheduler() {
  const schedule = process.env.ORDER_EXPIRATION_CRON || "*/5 * * * *";
  if (!cron.validate(schedule)) throw new Error("Invalid ORDER_EXPIRATION_CRON expression");

  cron.schedule(schedule, async () => {
    try {
      const count = await expireUnpaidOrders();
      if (count) console.log(`Expired ${count} unpaid order(s).`);
    } catch (error) {
      console.error("Order expiration check failed:", error.message);
    }
  });
  console.log(`Order expiration scheduler started: ${schedule}`);
}

module.exports = startOrderExpirationScheduler;
