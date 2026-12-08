const express = require("express");

const {
  createTopping,
  getAllToppings,
  getToppingById,
  updateTopping,
  deactivateTopping,
  permanentlyDeleteTopping,
  updateToppingStock,
  getLowStockToppings,
} = require("../controllers/toppingController");

const {
  protect,
  restrictTo,
} = require("../middleware/authMiddleware");

const router = express.Router();

// Admin authentication for all inventory routes
router.use(protect, restrictTo("admin", "demoAdmin"));

// Get low-stock toppings
router.get("/low-stock", getLowStockToppings);

// Get all toppings
router.get("/", getAllToppings);

// Create a topping
router.post("/", createTopping);

// Get one topping
router.get("/:id", getToppingById);

// Update topping information
router.patch("/:id", updateTopping);

// Manually update stock
router.patch("/:id/stock", updateToppingStock);

// Permanently remove an ingredient that is not referenced by any order.
router.delete("/:id/permanent", permanentlyDeleteTopping);

// Deactivate topping
router.delete("/:id", deactivateTopping);

module.exports = router;
