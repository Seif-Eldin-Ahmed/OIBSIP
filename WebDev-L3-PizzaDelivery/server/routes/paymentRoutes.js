const express = require("express");

const {
  createXPayCheckout,
  reconcileXPayOrder,
  handleXPayWebhook,
} = require("../controllers/paymentController");

const {
  protect,
  requireVerifiedEmail,
  restrictTo,
} = require("../middleware/authMiddleware");

const router = express.Router();

// Public XPay webhook endpoint
router.post("/xpay/webhook", handleXPayWebhook);

// Verify and reconcile an existing XPay payment (Admin only).
router.post(
  "/xpay/reconcile/:orderId",
  protect,
  restrictTo("admin"),
  reconcileXPayOrder,
);

// Create XPay checkout session
router.post(
  "/xpay/checkout/:orderId",
  protect,
  requireVerifiedEmail,
  restrictTo("customer"),
  createXPayCheckout,
);

module.exports = router;
