const mongoose = require("mongoose");

const Topping = require("../models/Topping");
const Order = require("../models/Order");
const AppError = require("../utils/AppError");

const TOPPING_CATEGORIES = [
  "base",
  "sauce",
  "cheese",
  "vegetable",
];

const ALLOWED_CREATE_FIELDS = [
  "name",
  "category",
  "description",
  "price",
  "stock",
  "lowStockThreshold",
  "isAvailable",
];

const ALLOWED_UPDATE_FIELDS = [
  "name",
  "category",
  "description",
  "price",
  "lowStockThreshold",
  "isAvailable",
];

// Validate MongoDB ObjectId
function validateToppingId(id) {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError("Invalid topping ID", 400);
  }
}

// Extract allowed fields only
function pickAllowedFields(body, allowedFields) {
  const data = {};

  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      data[field] = body[field];
    }
  }

  return data;
}

// Pagination helper
function getPagination(query) {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const limit = Math.min(
    Math.max(parseInt(query.limit, 10) || 20, 1),
    100,
  );

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}

// Create a new topping
async function createTopping(req, res, next) {
  try {
    const toppingData = pickAllowedFields(
      req.body,
      ALLOWED_CREATE_FIELDS,
    );

    if (!toppingData.name || !toppingData.category) {
      return next(
        new AppError(
          "Topping name and category are required",
          400,
        ),
      );
    }

    if (
      !TOPPING_CATEGORIES.includes(toppingData.category)
    ) {
      return next(
        new AppError("Invalid topping category", 400),
      );
    }

    const topping = await Topping.create(toppingData);

    res.status(201).json({
      success: true,
      message: "Topping created successfully",
      data: { topping },
    });
  } catch (error) {
    next(error);
  }
}

// Get all toppings with optional filters
async function getAllToppings(req, res, next) {
  try {
    const filter = {};

    if (req.query.category) {
      if (
        !TOPPING_CATEGORIES.includes(req.query.category)
      ) {
        return next(
          new AppError("Invalid topping category", 400),
        );
      }

      filter.category = req.query.category;
    }

    if (req.query.isAvailable !== undefined) {
      if (
        !["true", "false"].includes(req.query.isAvailable)
      ) {
        return next(
          new AppError(
            "isAvailable must be true or false",
            400,
          ),
        );
      }

      filter.isAvailable = req.query.isAvailable === "true";
    }

    if (req.query.lowStock === "true") {
      filter.$expr = {
        $lte: ["$stock", "$lowStockThreshold"],
      };
    }

    const { page, limit, skip } = getPagination(req.query);

    const [toppings, total] = await Promise.all([
      Topping.find(filter)
        .sort({ category: 1, name: 1 })
        .skip(skip)
        .limit(limit),

      Topping.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      results: toppings.length,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      data: { toppings },
    });
  } catch (error) {
    next(error);
  }
}

// Get one topping by ID
async function getToppingById(req, res, next) {
  try {
    validateToppingId(req.params.id);

    const topping = await Topping.findById(req.params.id);

    if (!topping) {
      return next(new AppError("Topping not found", 404));
    }

    res.status(200).json({
      success: true,
      data: { topping },
    });
  } catch (error) {
    next(error);
  }
}

// Update topping information
// Stock is managed separately through updateToppingStock
async function updateTopping(req, res, next) {
  try {
    validateToppingId(req.params.id);

    const updateData = pickAllowedFields(
      req.body,
      ALLOWED_UPDATE_FIELDS,
    );

    if (Object.keys(updateData).length === 0) {
      return next(
        new AppError(
          "No valid fields provided for update",
          400,
        ),
      );
    }

    if (
      updateData.category &&
      !TOPPING_CATEGORIES.includes(updateData.category)
    ) {
      return next(
        new AppError("Invalid topping category", 400),
      );
    }

    const topping = await Topping.findByIdAndUpdate(
      req.params.id,
      updateData,
      {
        new: true,
        runValidators: true,
      },
    );

    if (!topping) {
      return next(new AppError("Topping not found", 404));
    }

    res.status(200).json({
      success: true,
      message: "Topping updated successfully",
      data: { topping },
    });
  } catch (error) {
    next(error);
  }
}

// Deactivate a topping instead of permanently deleting it
async function deactivateTopping(req, res, next) {
  try {
    validateToppingId(req.params.id);

    const topping = await Topping.findByIdAndUpdate(
      req.params.id,
      { isAvailable: false },
      { new: true },
    );

    if (!topping) {
      return next(new AppError("Topping not found", 404));
    }

    res.status(200).json({
      success: true,
      message: "Topping deactivated successfully",
      data: { topping },
    });
  } catch (error) {
    next(error);
  }
}

// Permanently delete an ingredient only when no order snapshot references it.
async function permanentlyDeleteTopping(req, res, next) {
  let session;

  try {
    validateToppingId(req.params.id);
    session = await mongoose.startSession();

    await session.withTransaction(async () => {
      const topping = await Topping.findById(
        req.params.id,
      ).session(session);

      if (!topping) {
        throw new AppError("Topping not found", 404);
      }

      const referencedByOrder = await Order.exists({
        $or: [
          { "items.base.ingredientId": topping._id },
          { "items.sauce.ingredientId": topping._id },
          { "items.cheese.ingredientId": topping._id },
          { "items.vegetables.ingredientId": topping._id },
        ],
      }).session(session);

      if (referencedByOrder) {
        throw new AppError(
          "Cannot permanently delete this ingredient because it is referenced by an order",
          409,
        );
      }

      const result = await Topping.deleteOne(
        { _id: topping._id },
        { session },
      );

      if (result.deletedCount !== 1) {
        throw new AppError("Topping not found", 404);
      }
    });

    res.status(200).json({
      success: true,
      message: "Topping permanently deleted successfully",
    });
  } catch (error) {
    next(error);
  } finally {
    if (session) {
      await session.endSession();
    }
  }
}

// Manually set topping stock
async function updateToppingStock(req, res, next) {
  try {
    validateToppingId(req.params.id);

    const { stock } = req.body;

    if (
      stock === undefined ||
      typeof stock !== "number" ||
      !Number.isInteger(stock) ||
      stock < 0
    ) {
      return next(
        new AppError(
          "Stock must be a non-negative integer",
          400,
        ),
      );
    }

    const topping = await Topping.findByIdAndUpdate(
      req.params.id,
      { stock },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!topping) {
      return next(new AppError("Topping not found", 404));
    }

    res.status(200).json({
      success: true,
      message: "Topping stock updated successfully",
      data: { topping },
    });
  } catch (error) {
    next(error);
  }
}

// Get toppings that reached or passed their low-stock threshold
async function getLowStockToppings(req, res, next) {
  try {
    const { page, limit, skip } = getPagination(req.query);

    const filter = {
      $expr: {
        $lte: ["$stock", "$lowStockThreshold"],
      },
    };

    const [toppings, total] = await Promise.all([
      Topping.find(filter)
        .sort({ stock: 1, name: 1 })
        .skip(skip)
        .limit(limit),

      Topping.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      results: toppings.length,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      data: { toppings },
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  createTopping,
  getAllToppings,
  getToppingById,
  updateTopping,
  deactivateTopping,
  permanentlyDeleteTopping,
  updateToppingStock,
  getLowStockToppings,
};
