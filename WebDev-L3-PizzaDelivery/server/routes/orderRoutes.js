const express = require("express");

const {
  createOrder,
  getMyOrders,
  getMyOrder,
  getMyOrderTracking,
  cancelMyOrder,
  getAllOrders,
  getOrderById,
  updateOrderStatus,
} = require("../controllers/orderController");

const {
  protect,
  requireVerifiedEmail,
  restrictTo,
} = require("../middleware/authMiddleware");

const router = express.Router();

// ==========================================
// Customer Routes
// ==========================================

// Create a new order
router.post(
  "/",
  protect,
  requireVerifiedEmail,
  restrictTo("customer"),
  createOrder,
);

// Get all orders belonging to the logged-in customer
router.get(
  "/my-orders",
  protect,
  restrictTo("customer"),
  getMyOrders,
);

// Get a specific order belonging to the logged-in customer
router.get(
  "/my-orders/:orderId",
  protect,
  restrictTo("customer"),
  getMyOrder,
);

// Poll this endpoint to retrieve the latest customer-visible status
router.get(
  "/my-orders/:orderId/tracking",
  protect,
  restrictTo("customer"),
  getMyOrderTracking,
);

// Cancel a pending order
router.patch(
  "/my-orders/:orderId/cancel",
  protect,
  restrictTo("customer"),
  cancelMyOrder,
);

// ==========================================
// Admin Routes
// ==========================================

// Get all orders
router.get(
  "/admin",
  protect,
  restrictTo("admin", "demoAdmin"),
  getAllOrders,
);

// Get a specific order
router.get(
  "/admin/:orderId",
  protect,
  restrictTo("admin", "demoAdmin"),
  getOrderById,
);

// Update order status
router.patch(
  "/admin/:orderId/status",
  protect,
  restrictTo("admin", "demoAdmin"),
  updateOrderStatus,
);

module.exports = router;
