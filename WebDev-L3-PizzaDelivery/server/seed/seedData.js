require("dotenv").config();

const mongoose = require("mongoose");

const connectDB = require("../config/db");

const PizzaSize = require("../models/PizzaSize");
const Topping = require("../models/Topping");

// Initial pizza sizes
const pizzaSizes = [
  {
    name: "Small",
    priceMultiplier: 0.8,
    isAvailable: true,
  },
  {
    name: "Medium",
    priceMultiplier: 1,
    isAvailable: true,
  },
  {
    name: "Large",
    priceMultiplier: 1.3,
    isAvailable: true,
  },
];

// Initial pizza bases
const bases = [
  {
    name: "Thin Crust",
    category: "base",
    description: "Classic thin and crispy pizza base",
    price: 0,
    stock: 50,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "Thick Crust",
    category: "base",
    description: "Soft and thick pizza base",
    price: 10,
    stock: 40,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "Cheese Burst",
    category: "base",
    description: "Crust filled with melted cheese",
    price: 30,
    stock: 30,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "Whole Wheat",
    category: "base",
    description: "Healthy whole wheat pizza base",
    price: 15,
    stock: 35,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "Gluten Free",
    category: "base",
    description: "Gluten-free pizza base",
    price: 25,
    stock: 25,
    lowStockThreshold: 10,
    isAvailable: true,
  },
];

// Initial sauces
const sauces = [
  {
    name: "Classic Tomato",
    category: "sauce",
    description: "Traditional tomato pizza sauce",
    price: 0,
    stock: 50,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "BBQ Sauce",
    category: "sauce",
    description: "Smoky barbecue pizza sauce",
    price: 10,
    stock: 40,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "Pesto Sauce",
    category: "sauce",
    description: "Fresh basil pesto sauce",
    price: 15,
    stock: 30,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "Alfredo Sauce",
    category: "sauce",
    description: "Creamy white Alfredo sauce",
    price: 20,
    stock: 35,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "Spicy Sauce",
    category: "sauce",
    description: "Spicy tomato sauce",
    price: 10,
    stock: 25,
    lowStockThreshold: 10,
    isAvailable: true,
  },
];

// Initial cheeses
const cheeses = [
  {
    name: "Mozzarella",
    category: "cheese",
    description: "Classic mozzarella cheese",
    price: 20,
    stock: 50,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "Cheddar",
    category: "cheese",
    description: "Rich cheddar cheese",
    price: 25,
    stock: 40,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "Parmesan",
    category: "cheese",
    description: "Grated parmesan cheese",
    price: 30,
    stock: 30,
    lowStockThreshold: 10,
    isAvailable: true,
  },
];

// Initial vegetables
const vegetables = [
  {
    name: "Mushrooms",
    category: "vegetable",
    description: "Fresh sliced mushrooms",
    price: 15,
    stock: 30,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "Olives",
    category: "vegetable",
    description: "Sliced black olives",
    price: 10,
    stock: 25,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "Green Peppers",
    category: "vegetable",
    description: "Fresh green bell peppers",
    price: 12,
    stock: 30,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "Onions",
    category: "vegetable",
    description: "Fresh sliced onions",
    price: 8,
    stock: 35,
    lowStockThreshold: 10,
    isAvailable: true,
  },
  {
    name: "Sweet Corn",
    category: "vegetable",
    description: "Sweet corn kernels",
    price: 10,
    stock: 40,
    lowStockThreshold: 10,
    isAvailable: true,
  },
];

const toppings = [
  ...bases,
  ...sauces,
  ...cheeses,
  ...vegetables,
];

async function seedData() {
  try {
    // 1. Connect to MongoDB
    await connectDB();

    // 2. Insert sizes without duplicating existing records
    await PizzaSize.bulkWrite(
      pizzaSizes.map((size) => ({
        updateOne: {
          filter: { name: size.name },
          update: {
            $setOnInsert: size,
          },
          upsert: true,
        },
      })),
    );

    // 3. Insert or update topping categories
    await Topping.bulkWrite(
      toppings.map((topping) => {
        const {
          category,
          lowStockThreshold,
          ...insertData
        } = topping;

        return {
          updateOne: {
            filter: { name: topping.name },
            update: {
              $set: {
                category,
                lowStockThreshold,
              },
              $setOnInsert: insertData,
            },
            upsert: true,
          },
        };
      }),
    );

    console.log("Seed data inserted successfully!");
    console.log(`Pizza sizes: ${pizzaSizes.length}`);
    console.log(`Bases: ${bases.length}`);
    console.log(`Sauces: ${sauces.length}`);
    console.log(`Cheeses: ${cheeses.length}`);
    console.log(`Vegetables: ${vegetables.length}`);
  } catch (error) {
    console.error("Seeding failed:", error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    console.log("MongoDB connection closed.");
  }
}

seedData();
