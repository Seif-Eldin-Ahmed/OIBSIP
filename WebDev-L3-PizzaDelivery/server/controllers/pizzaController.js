const mongoose = require("mongoose");
const Pizza = require("../models/Pizza");
const AppError = require("../utils/AppError");

// Create a new pizza
async function createPizza(req, res, next) {
  try {
    const newPizza = await Pizza.create(req.body);

    res.status(201).json({
      success: true,
      message: "Pizza created successfully",
      data: newPizza,
    });
  } catch (error) {
    next(error);
  }
}

// Get all pizzas

async function getAllPizzas(req, res, next) {
  try {
    const filter = {};

    // 1. Filter by availability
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

    // 2. Validate price filters
    const { minPrice, maxPrice } = req.query;

    if (
      minPrice !== undefined &&
      (minPrice.trim() === "" ||
        !Number.isFinite(Number(minPrice)) ||
        Number(minPrice) < 0)
    ) {
      return next(
        new AppError(
          "minPrice must be a valid non-negative number",
          400,
        ),
      );
    }

    if (
      maxPrice !== undefined &&
      (maxPrice.trim() === "" ||
        !Number.isFinite(Number(maxPrice)) ||
        Number(maxPrice) < 0)
    ) {
      return next(
        new AppError(
          "maxPrice must be a valid non-negative number",
          400,
        ),
      );
    }

    if (
      minPrice !== undefined &&
      maxPrice !== undefined &&
      Number(minPrice) > Number(maxPrice)
    ) {
      return next(
        new AppError(
          "minPrice cannot be greater than maxPrice",
          400,
        ),
      );
    }

    // 3. Apply price filters
    if (minPrice !== undefined || maxPrice !== undefined) {
      filter.basePrice = {};

      if (minPrice !== undefined) {
        filter.basePrice.$gte = Number(minPrice);
      }

      if (maxPrice !== undefined) {
        filter.basePrice.$lte = Number(maxPrice);
      }
    }

    // 4. Sorting
    const sortOptions = {
      price_asc: { basePrice: 1 },
      price_desc: { basePrice: -1 },
      name_asc: { name: 1 },
      name_desc: { name: -1 },
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
    };

    const sortBy = req.query.sort || "newest";

    if (!sortOptions[sortBy]) {
      return next(
        new AppError(
          "Invalid sort value. Use price_asc, price_desc, name_asc, name_desc, newest, or oldest",
          400,
        ),
      );
    }

    // 5. Pagination
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 10;

    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      return next(
        new AppError(
          "page must be positive and limit must be between 1 and 100",
          400,
        ),
      );
    }

    const skip = (page - 1) * limit;

    // 6. Execute queries
    const [pizzas, totalResults] = await Promise.all([
      Pizza.find(filter)
        .sort(sortOptions[sortBy])
        .skip(skip)
        .limit(limit),

      Pizza.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(totalResults / limit);

    // 7. Send response
    res.status(200).json({
      success: true,
      results: pizzas.length,
      pagination: {
        page,
        limit,
        totalResults,
        totalPages,
      },
      data: pizzas,
    });
  } catch (error) {
    next(error);
  }
}

// Get a single pizza by ID
async function getPizzaById(req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return next(new AppError("Invalid pizza ID", 400));
    }

    const pizza = await Pizza.findById(req.params.id);

    if (!pizza) {
      return next(new AppError("Pizza not found", 404));
    }

    res.status(200).json({
      success: true,
      data: pizza,
    });
  } catch (error) {
    next(error);
  }
}

// Update a pizza
async function updatePizza(req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return next(new AppError("Invalid pizza ID", 400));
    }

    const updatedPizza = await Pizza.findByIdAndUpdate(
      req.params.id,
      req.body,
      {
        new: true,
        runValidators: true,
      },
    );

    if (!updatedPizza) {
      return next(new AppError("Pizza not found", 404));
    }

    res.status(200).json({
      success: true,
      message: "Pizza updated successfully",
      data: updatedPizza,
    });
  } catch (error) {
    next(error);
  }
}

// Delete a pizza
async function deletePizza(req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return next(new AppError("Invalid pizza ID", 400));
    }

    const deletedPizza = await Pizza.findByIdAndDelete(
      req.params.id,
    );

    if (!deletedPizza) {
      return next(new AppError("Pizza not found", 404));
    }

    res.status(200).json({
      success: true,
      message: "Pizza deleted successfully",
      data: deletedPizza,
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  createPizza,
  getAllPizzas,
  getPizzaById,
  updatePizza,
  deletePizza,
};
