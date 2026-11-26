const mongoose = require("mongoose");

const Pizza = require("../models/Pizza");
const PizzaSize = require("../models/PizzaSize");
const Topping = require("../models/Topping");
const AppError = require("../utils/AppError");

const NO_CHEESE_ID = "__no_cheese__";

// Get all available Pizza Builder options
async function getPizzaBuilderOptions(req, res, next) {
  try {
    const [
      pizzas,
      sizes,
      bases,
      sauces,
      cheeses,
      vegetables,
    ] = await Promise.all([
      Pizza.find({ isAvailable: true }).sort({ name: 1 }),

      PizzaSize.find({ isAvailable: true }).sort({
        name: 1,
      }),

      Topping.find({
        category: "base",
        isAvailable: true,
        stock: { $gt: 0 },
      }).sort({ name: 1 }),

      Topping.find({
        category: "sauce",
        isAvailable: true,
        stock: { $gt: 0 },
      }).sort({ name: 1 }),

      Topping.find({
        category: "cheese",
        isAvailable: true,
        stock: { $gt: 0 },
      }).sort({ name: 1 }),

      Topping.find({
        category: "vegetable",
        isAvailable: true,
        stock: { $gt: 0 },
      }).sort({ name: 1 }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        pizzas,
        sizes,
        bases,
        sauces,
        cheeses,
        vegetables,
      },
    });
  } catch (error) {
    next(error);
  }
}

// Calculate custom pizza price
async function calculatePizzaPrice(req, res, next) {
  try {
    // 1. Validate request body
    if (
      !req.body ||
      typeof req.body !== "object" ||
      Array.isArray(req.body)
    ) {
      return next(
        new AppError("Invalid request body", 400),
      );
    }

    const {
      pizzaId,
      sizeId,
      baseId,
      sauceId,
      cheeseId,
      vegetableIds = [],
    } = req.body;
    const noCheese = cheeseId === NO_CHEESE_ID;

    // 2. Validate required fields
    if (
      !pizzaId ||
      !sizeId ||
      !baseId ||
      !sauceId ||
      !cheeseId
    ) {
      return next(
        new AppError(
          "Pizza, size, base, sauce, and cheese are required",
          400,
        ),
      );
    }

    // 3. Validate all IDs
    const requiredIds = [
      pizzaId,
      sizeId,
      baseId,
      sauceId,
      ...(!noCheese ? [cheeseId] : []),
    ];

    if (
      requiredIds.some(
        (id) =>
          typeof id !== "string" ||
          !mongoose.Types.ObjectId.isValid(id),
      )
    ) {
      return next(new AppError("Invalid ID format", 400));
    }

    // 4. Validate vegetables array
    if (!Array.isArray(vegetableIds)) {
      return next(
        new AppError("Vegetable IDs must be an array", 400),
      );
    }

    if (
      vegetableIds.some(
        (id) =>
          typeof id !== "string" ||
          !mongoose.Types.ObjectId.isValid(id),
      )
    ) {
      return next(
        new AppError(
          "One or more vegetable IDs are invalid",
          400,
        ),
      );
    }

    // 5. Prevent duplicate vegetables
    if (
      new Set(vegetableIds).size !== vegetableIds.length
    ) {
      return next(
        new AppError(
          "Duplicate vegetables are not allowed",
          400,
        ),
      );
    }

    // 6. Fetch pizza, size, and selected ingredients
    const allIngredientIds = [
      baseId,
      sauceId,
      ...(!noCheese ? [cheeseId] : []),
      ...vegetableIds,
    ];

    const [pizza, size, selectedIngredients] =
      await Promise.all([
        Pizza.findOne({
          _id: pizzaId,
          isAvailable: true,
        }),

        PizzaSize.findOne({
          _id: sizeId,
          isAvailable: true,
        }),

        Topping.find({
          _id: { $in: allIngredientIds },
          isAvailable: true,
          stock: { $gt: 0 },
        }),
      ]);

    // 7. Validate pizza and size
    if (!pizza) {
      return next(
        new AppError("Pizza not found or unavailable", 404),
      );
    }

    if (!size) {
      return next(
        new AppError(
          "Pizza size not found or unavailable",
          404,
        ),
      );
    }

    // 8. Validate ingredient availability
    if (
      selectedIngredients.length !== allIngredientIds.length
    ) {
      return next(
        new AppError(
          "One or more selected ingredients are unavailable or not found",
          400,
        ),
      );
    }

    // 9. Organize selected ingredients by category
    const ingredientsMap = new Map(
      selectedIngredients.map((ingredient) => [
        ingredient._id.toString(),
        ingredient,
      ]),
    );

    const base = ingredientsMap.get(baseId);
    const sauce = ingredientsMap.get(sauceId);
    const cheese = noCheese
      ? null
      : ingredientsMap.get(cheeseId);

    const vegetables = vegetableIds.map((id) =>
      ingredientsMap.get(id),
    );

    if (
      !base ||
      base.category !== "base" ||
      !sauce ||
      sauce.category !== "sauce" ||
      (!noCheese &&
        (!cheese || cheese.category !== "cheese"))
    ) {
      return next(
        new AppError(
          "Selected base, sauce, or cheese has an invalid category",
          400,
        ),
      );
    }

    if (
      vegetables.some(
        (vegetable) =>
          !vegetable || vegetable.category !== "vegetable",
      )
    ) {
      return next(
        new AppError(
          "One or more selected ingredients are not vegetables",
          400,
        ),
      );
    }

    // 10. Calculate adjusted pizza price
    const adjustedBasePrice =
      pizza.basePrice * size.priceMultiplier;

    // 11. Calculate ingredient prices
    const ingredientDetails = selectedIngredients.map(
      (ingredient) => ({
        id: ingredient._id,
        name: ingredient.name,
        category: ingredient.category,
        price: ingredient.price,
        quantity: 1,
        subtotal: Number(ingredient.price.toFixed(2)),
      }),
    );

    const ingredientsPrice = ingredientDetails.reduce(
      (total, ingredient) => total + ingredient.subtotal,
      0,
    );

    // 12. Calculate final price
    const finalPrice = Number(
      (adjustedBasePrice + ingredientsPrice).toFixed(2),
    );

    // 13. Send response
    res.status(200).json({
      success: true,
      data: {
        pizza: {
          id: pizza._id,
          name: pizza.name,
          basePrice: pizza.basePrice,
          image: pizza.image,
        },

        size: {
          id: size._id,
          name: size.name,
          priceMultiplier: size.priceMultiplier,
        },

        base: {
          id: base._id,
          name: base.name,
          price: base.price,
        },

        sauce: {
          id: sauce._id,
          name: sauce.name,
          price: sauce.price,
        },

        cheese: {
          id: noCheese ? NO_CHEESE_ID : cheese._id,
          name: noCheese ? "No Cheese" : cheese.name,
          price: noCheese ? 0 : cheese.price,
        },

        vegetables: vegetables.map((vegetable) => ({
          id: vegetable._id,
          name: vegetable.name,
          price: vegetable.price,
        })),

        ingredients: ingredientDetails,

        pricing: {
          basePrice: pizza.basePrice,
          sizeMultiplier: size.priceMultiplier,
          adjustedBasePrice: Number(
            adjustedBasePrice.toFixed(2),
          ),
          ingredientsPrice: Number(
            ingredientsPrice.toFixed(2),
          ),
          finalPrice,
        },
      },
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getPizzaBuilderOptions,
  calculatePizzaPrice,
};
