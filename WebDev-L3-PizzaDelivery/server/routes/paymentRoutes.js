const express = require("express");

const {
  createXPayCheckout,
} = require("../controllers/paymentController");

const {
  protect,
  requireVerifiedEmail,
  restrictTo,
} = require("../middleware/authMiddleware");

const router = express.Router();

// Create XPay checkout session
router.post(
  "/xpay/checkout/:orderId",
  protect,
  requireVerifiedEmail,
  restrictTo("customer"),
  createXPayCheckout,
);

module.exports = router;
