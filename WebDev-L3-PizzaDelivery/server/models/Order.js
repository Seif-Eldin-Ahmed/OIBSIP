const mongoose = require("mongoose");
const { normalizePhoneNumber } = require("../utils/phoneNumber");

// Helper function to round prices to 2 decimal places
function roundMoney(value) {
  return Number(value.toFixed(2));
}

// Ingredient snapshot schema
const ingredientSchema = new mongoose.Schema(
  {
    ingredientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Topping",
      required: true,
    },

    name: {
      type: String,
      required: true,
      trim: true,
    },

    category: {
      type: String,
      required: true,
      enum: ["base", "sauce", "cheese", "vegetable"],
    },

    price: {
      type: Number,
      required: true,
      min: 0,
    },

    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: "Ingredient quantity must be an integer",
      },
      default: 1,
    },

    subtotal: {
      type: Number,
      required: true,
      min: 0,
    },
  },
  {
    _id: false,
  },
);

// Order Item Schema
const orderItemSchema = new mongoose.Schema({
  pizza: {
    pizzaId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Pizza",
      required: true,
    },

    name: {
      type: String,
      required: true,
      trim: true,
    },

    basePrice: {
      type: Number,
      required: true,
      min: 0.01,
    },
  },

  size: {
    sizeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PizzaSize",
      required: true,
    },

    name: {
      type: String,
      required: true,
      trim: true,
    },

    priceMultiplier: {
      type: Number,
      required: true,
      min: 0.1,
    },
  },

  base: {
    type: ingredientSchema,
    required: true,
  },

  sauce: {
    type: ingredientSchema,
    required: true,
  },

  cheese: {
    type: ingredientSchema,
    default: null,
  },

  vegetables: {
    type: [ingredientSchema],
    default: [],
    validate: {
      validator: (vegetables) =>
        vegetables.every(
          (vegetable) => vegetable.category === "vegetable",
        ),
      message:
        "All selected vegetables must have vegetable category",
    },
  },

  quantity: {
    type: Number,
    required: true,
    min: 1,
    validate: {
      validator: Number.isInteger,
      message: "Pizza quantity must be an integer",
    },
  },

  unitPrice: {
    type: Number,
    required: true,
    min: 0.01,
  },

  subtotal: {
    type: Number,
    required: true,
    min: 0.01,
  },
});

// Validate Order Item calculations
orderItemSchema.pre("validate", function () {
  const ingredients = [
    this.base,
    this.sauce,
    this.cheese,
    ...(this.vegetables || []),
  ].filter(Boolean);

  for (const ingredient of ingredients) {
    if (
      ingredient.category === "base" ||
      ingredient.category === "sauce" ||
      ingredient.category === "cheese"
    ) {
      if (
        ingredient.quantity !== 1 ||
        ingredient.subtotal !== roundMoney(ingredient.price)
      ) {
        this.invalidate(
          ingredient.category,
          "Ingredient subtotal does not match its price and quantity",
        );
      }
    } else if (
      ingredient.subtotal !==
      roundMoney(ingredient.price * ingredient.quantity)
    ) {
      this.invalidate(
        "vegetables",
        "Vegetable subtotal does not match its price and quantity",
      );
    }
  }

  const basePrice = this.pizza?.basePrice;
  const multiplier = this.size?.priceMultiplier;

  if (
    Number.isFinite(basePrice) &&
    Number.isFinite(multiplier) &&
    ingredients.every((ingredient) =>
      Number.isFinite(ingredient.subtotal),
    ) &&
    this.base?.category === "base" &&
    this.sauce?.category === "sauce" &&
    (!this.cheese || this.cheese.category === "cheese")
  ) {
    const ingredientsTotal = ingredients.reduce(
      (total, ingredient) => total + ingredient.subtotal,
      0,
    );

    const expectedUnitPrice = roundMoney(
      basePrice * multiplier + ingredientsTotal,
    );

    if (this.unitPrice !== expectedUnitPrice) {
      this.invalidate(
        "unitPrice",
        "Unit price does not match the item details",
      );
    }
  }

  if (
    Number.isFinite(this.unitPrice) &&
    Number.isInteger(this.quantity) &&
    this.quantity >= 1
  ) {
    const expectedSubtotal = roundMoney(
      this.unitPrice * this.quantity,
    );

    if (this.subtotal !== expectedSubtotal) {
      this.invalidate(
        "subtotal",
        "Item subtotal does not match unit price and quantity",
      );
    }
  }
});

// Delivery Address Schema
const deliveryAddressSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: [true, "Recipient name is required"],
      trim: true,
    },

    phone: {
      type: String,
      required: [true, "Phone number is required"],
      trim: true,
      validate: {
        validator: (value) => normalizePhoneNumber(value) !== null,
        message: "Enter a valid phone number (7 to 15 digits, with optional + and spaces or hyphens).",
      },
    },

    street: {
      type: String,
      required: [true, "Street address is required"],
      trim: true,
    },

    city: {
      type: String,
      required: [true, "City is required"],
      trim: true,
    },

    additionalDetails: {
      type: String,
      trim: true,
      maxlength: [
        200,
        "Additional details cannot exceed 200 characters",
      ],
    },
  },
  {
    _id: false,
  },
);

// XPay Session Cancellation Schema
const xpayCancellationSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: [
        "not_requested",
        "pending",
        "succeeded",
        "failed",
        "not_required",
        "requires_review",
      ],
      default: "not_requested",
    },

    attempts: {
      type: Number,
      min: 0,
      default: 0,
      validate: {
        validator: Number.isInteger,
        message: "Cancellation attempts must be an integer",
      },
    },

    requestedAt: {
      type: Date,
      default: null,
    },

    lastAttemptAt: {
      type: Date,
      default: null,
    },

    nextRetryAt: {
      type: Date,
      default: null,
    },

    lastError: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },

    reviewReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },

    completedAt: {
      type: Date,
      default: null,
    },
  },
  {
    _id: false,
  },
);

// Payment Schema
const paymentSchema = new mongoose.Schema(
  {
    method: {
      type: String,
      required: true,
      enum: ["pending", "XPay"],
      default: "pending",
    },

    status: {
      type: String,
      enum: ["pending", "paid", "failed", "refunded"],
      default: "pending",
    },

    xpayPaymentId: {
      type: String,
      default: null,
    },

    xpayTransactionId: {
      type: String,
      default: null,
    },

    xpayCheckoutUrl: {
      type: String,
      default: null,
    },

    xpayCancellation: {
      type: xpayCancellationSchema,
      default: () => ({}),
    },
  },
  {
    _id: false,
  },
);

// Order Status History Schema
const statusHistorySchema = new mongoose.Schema(
  {
    status: {
      type: String,
      required: true,
      enum: [
        "pending",
        "confirmed",
        "preparing",
        "out_for_delivery",
        "delivered",
        "cancelled",
        "expired",
      ],
    },

    changedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },

    note: {
      type: String,
      trim: true,
      maxlength: [
        200,
        "Status history note cannot exceed 200 characters",
      ],
      default: "",
    },
  },
  {
    _id: false,
  },
);

// Main Order Schema
const orderSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    items: {
      type: [orderItemSchema],
      required: true,
      validate: {
        validator: (items) =>
          Array.isArray(items) && items.length > 0,
        message: "An order must contain at least one item",
      },
    },

    deliveryAddress: {
      type: deliveryAddressSchema,
      required: true,
    },

    pricing: {
      subtotal: {
        type: Number,
        required: true,
        min: 0.01,
      },

      deliveryFee: {
        type: Number,
        required: true,
        min: 0,
        default: 0,
      },

      totalPrice: {
        type: Number,
        required: true,
        min: 0.01,
      },
    },

    orderStatus: {
      type: String,
      enum: [
        "pending",
        "confirmed",
        "preparing",
        "out_for_delivery",
        "delivered",
        "cancelled",
        "expired",
      ],
      default: "pending",
    },

    statusHistory: {
      type: [statusHistorySchema],
      default: [],
    },

    payment: {
      type: paymentSchema,
      default: () => ({}),
    },

    inventoryReleased: {
      type: Boolean,
      default: false,
      required: true,
    },

    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 30 * 60 * 1000),
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

// Validate Order pricing calculations
orderSchema.pre("validate", function () {
  const items = this.items || [];

  if (
    items.every((item) => Number.isFinite(item.subtotal))
  ) {
    const expectedSubtotal = roundMoney(
      items.reduce(
        (total, item) => total + item.subtotal,
        0,
      ),
    );

    if (this.pricing?.subtotal !== expectedSubtotal) {
      this.invalidate(
        "pricing.subtotal",
        "Order subtotal does not match items subtotals",
      );
    }
  }

  const subtotal = this.pricing?.subtotal;
  const deliveryFee = this.pricing?.deliveryFee;

  if (
    Number.isFinite(subtotal) &&
    Number.isFinite(deliveryFee)
  ) {
    const expectedTotal = roundMoney(
      subtotal + deliveryFee,
    );

    if (this.pricing?.totalPrice !== expectedTotal) {
      this.invalidate(
        "pricing.totalPrice",
        "Total price does not match subtotal and delivery fee",
      );
    }
  }
});

const Order = mongoose.model("Order", orderSchema);

module.exports = Order;
