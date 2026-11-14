const mongoose = require("mongoose");

const pizzaSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Pizza name is required"],
      trim: true,
      minlength: [
        3,
        "Pizza name must be at least 3 characters",
      ],
      maxlength: [
        50,
        "Pizza name cannot exceed 50 characters",
      ],
    },

    description: {
      type: String,
      required: [true, "Pizza description is required"],
      trim: true,
      minlength: [
        10,
        "Description must be at least 10 characters",
      ],
      maxlength: [
        300,
        "Description cannot exceed 300 characters",
      ],
    },

    basePrice: {
      type: Number,
      required: [true, "Pizza price is required"],
      min: [0.01, "Pizza price must be greater than zero"],
    },

    image: {
      type: String,
      required: [true, "Pizza image is required"],
      trim: true,
      match: [
        /^https?:\/\/.+/i,
        "Please provide a valid image URL",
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

const Pizza = mongoose.model("Pizza", pizzaSchema);

module.exports = Pizza;
