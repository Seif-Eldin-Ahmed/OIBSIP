const express = require("express");

const {
  getPizzaBuilderOptions,
  calculatePizzaPrice,
} = require("../controllers/pizzaBuilderController");

const router = express.Router();

// Get available pizzas, sizes, and toppings
router.get("/options", getPizzaBuilderOptions);

// Calculate custom pizza price
router.post("/calculate", calculatePizzaPrice);

module.exports = router;
