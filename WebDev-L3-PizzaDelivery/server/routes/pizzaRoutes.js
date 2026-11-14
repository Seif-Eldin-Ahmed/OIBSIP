const express = require("express");

const {
  createPizza,
  getAllPizzas,
  getPizzaById,
  updatePizza,
  deletePizza,
} = require("../controllers/pizzaController");

const {
  protect,
  restrictTo,
} = require("../middleware/authMiddleware");

const router = express.Router();

// Public routes
router.get("/", getAllPizzas);
router.get("/:id", getPizzaById);

// Admin-only routes
router.post("/", protect, restrictTo("admin"), createPizza);
router.patch(
  "/:id",
  protect,
  restrictTo("admin"),
  updatePizza,
);
router.delete(
  "/:id",
  protect,
  restrictTo("admin"),
  deletePizza,
);

module.exports = router;
