const express = require("express");

const requireSchedulerAuth = require("../middleware/schedulerAuthMiddleware");
const { expireUnpaidOrders } = require("../services/orderExpirationService");
const { runDailyLowStock } = require("../services/lowStockDailyRunService");
const { shouldRunLowStock } = require("../utils/lowStockSchedule");

const router = express.Router();

router.use(requireSchedulerAuth);

router.post("/order-expiration", async (req, res) => {
  try {
    const expiredCount = await expireUnpaidOrders();
    return res.status(200).json({ success: true, expiredCount });
  } catch {
    return res.status(500).json({
      success: false,
      message: "Order expiration job failed",
    });
  }
});

router.post("/low-stock", async (req, res) => {
  const scheduleTrigger = req.get("x-github-schedule") || "manual";
  if (!shouldRunLowStock(new Date(), scheduleTrigger)) {
    return res.status(200).json({
      success: true,
      skipped: true,
      message: "Low-stock check is outside its scheduled Cairo run window",
    });
  }

  try {
    const result = await runDailyLowStock();
    if (result.skipped) {
      return res.status(200).json({
        success: true,
        skipped: true,
        message: "Low-stock check is already running or has completed for today",
      });
    }
    return res.status(200).json({ success: true, alertedCount: result.alertedCount });
  } catch {
    return res.status(500).json({
      success: false,
      message: "Low-stock check failed",
    });
  }
});

module.exports = router;
