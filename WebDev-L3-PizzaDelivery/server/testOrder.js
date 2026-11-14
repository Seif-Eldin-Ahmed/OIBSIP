const mongoose = require("mongoose");
const Order = require("./models/Order");

async function testOrderModel() {
  // Generate a fake User ID (no database connection needed)
  const userId = new mongoose.Types.ObjectId();

  // Test 1: Valid Order
  const validOrder = new Order({
    user: userId,

    items: [
      {
        pizza: {
          pizzaId: "6aec0df9493e0ce9be2c3352",
          name: "Margherita",
          basePrice: 150,
        },

        size: {
          sizeId: "6aed189ba20f3649841a2115",
          name: "Large",
          priceMultiplier: 1.3,
        },

        toppings: [
          {
            toppingId: "6aed189ba20f3649841a2116",
            name: "Extra Cheese",
            price: 20,
            quantity: 1,
            subtotal: 20,
          },
          {
            toppingId: "6aed189ba20f3649841a2117",
            name: "Pepperoni",
            price: 30,
            quantity: 2,
            subtotal: 60,
          },
        ],

        quantity: 2,
        unitPrice: 275,
        subtotal: 550,
      },
    ],

    deliveryAddress: {
      fullName: "Test Customer",
      phone: "01012345678",
      street: "123 Test Street",
      city: "Cairo",
    },

    pricing: {
      subtotal: 550,
      deliveryFee: 25,
      totalPrice: 575,
    },
  });

  try {
    await validOrder.validate();

    console.log("✅ Valid Order Test Passed!");
    console.log("Payment:", validOrder.payment);
    console.log("Order Status:", validOrder.orderStatus);
  } catch (error) {
    console.log("❌ Valid Order Test Failed!");
    console.log(error.message);
  }

  // Test 2: Invalid Order (Wrong Unit Price)
  const invalidOrder = new Order({
    ...validOrder.toObject(),

    items: [
      {
        ...validOrder.items[0].toObject(),
        unitPrice: 274,
        subtotal: 548,
      },
    ],

    pricing: {
      subtotal: 548,
      deliveryFee: 25,
      totalPrice: 573,
    },
  });

  try {
    await invalidOrder.validate();

    console.log("❌ Invalid Order Test Failed!");
    console.log(
      "The model accepted an incorrect unit price.",
    );
  } catch (error) {
    console.log("✅ Invalid Order Test Passed!");
    console.log("Validation Error:", error.message);
  }
}

testOrderModel();
