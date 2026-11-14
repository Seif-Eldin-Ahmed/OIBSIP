const mongoose = require("mongoose");

const TOPPING_CATEGORIES = [
  "base",
  "sauce",
  "cheese",
  "vegetable",
];

const toppingSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Topping name is required"],
      trim: true,
      minlength: [
        2,
        "Topping name must be at least 2 characters",
      ],
      maxlength: [
        50,
        "Topping name cannot exceed 50 characters",
      ],
      unique: true,
    },

    category: {
      type: String,
      required: [true, "Topping category is required"],
      enum: {
        values: TOPPING_CATEGORIES,
        message:
          "Category must be base, sauce, cheese, or vegetable",
      },
    },

    description: {
      type: String,
      trim: true,
      maxlength: [
        200,
        "Description cannot exceed 200 characters",
      ],
    },

    price: {
      type: Number,
      required: [true, "Topping price is required"],
      min: [0, "Topping price cannot be negative"],
    },

    stock: {
      type: Number,
      required: [true, "Topping stock is required"],
      min: [0, "Stock cannot be negative"],
      default: 0,
      validate: {
        validator: Number.isInteger,
        message: "Stock must be an integer",
      },
    },

    lowStockThreshold: {
      type: Number,
      required: [true, "Low stock threshold is required"],
      min: [0, "Low stock threshold cannot be negative"],
      default: 20,
      validate: {
        validator: Number.isInteger,
        message: "Low stock threshold must be an integer",
      },
    },

    lowStockAlertSent: {
      type: Boolean,
      default: false,
    },

    isAvailable: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  },
);

const Topping = mongoose.model("Topping", toppingSchema);

module.exports = Topping;
