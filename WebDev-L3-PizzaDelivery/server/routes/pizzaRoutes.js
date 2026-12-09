const express = require("express");

const {
  createPizza,
  getAllPizzas,
  getPizzaById,
  updatePizza,
  deletePizza,
  authorizePizzaImageUpload,
  uploadPizzaImage,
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
router.post("/images/upload", authorizePizzaImageUpload, uploadPizzaImage);
router.post("/", protect, restrictTo("admin", "demoAdmin"), createPizza);
router.patch(
  "/:id",
  protect,
  restrictTo("admin", "demoAdmin"),
  updatePizza,
);
router.delete(
  "/:id",
  protect,
  restrictTo("admin", "demoAdmin"),
  deletePizza,
);

module.exports = router;
