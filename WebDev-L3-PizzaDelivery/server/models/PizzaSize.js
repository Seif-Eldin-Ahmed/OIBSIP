const mongoose = require("mongoose");

const pizzaSizeSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Size name is required"],
      enum: {
        values: ["Small", "Medium", "Large"],
        message: "Size must be Small, Medium, or Large",
      },
      unique: true,
    },

    priceMultiplier: {
      type: Number,
      required: [true, "Price multiplier is required"],
      min: [
        0.1,
        "Price multiplier must be greater than zero",
      ],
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

const PizzaSize = mongoose.model(
  "PizzaSize",
  pizzaSizeSchema,
);

module.exports = PizzaSize;
