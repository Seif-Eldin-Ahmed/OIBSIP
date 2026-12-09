const mongoose = require("mongoose");

const Pizza = require("../models/Pizza");
const PizzaSize = require("../models/PizzaSize");
const Topping = require("../models/Topping");
const Order = require("../models/Order");
const AppError = require("../utils/AppError");
const { normalizePhoneNumber } = require("../utils/phoneNumber");

const {
  ORDER_STATUSES,
  ALLOWED_STATUS_TRANSITIONS,
  getTracking,
  getInventoryRequirements,
} = require("../utils/orderLifecycle");

const NO_CHEESE_ID = "__no_cheese__";

function roundMoney(value) {
  return Number(value.toFixed(2));
}

function isValidId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

function getPagination(query) {
  const page =
    query.page === undefined ? 1 : Number(query.page);
  const limit =
    query.limit === undefined ? 10 : Number(query.limit);

  if (
    !Number.isInteger(page) ||
    !Number.isInteger(limit) ||
    page < 1 ||
    limit < 1 ||
    limit > 50
  ) {
    throw new AppError("Invalid pagination values", 400);
  }

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}

// Record an order status change
function addStatusHistory(order, status, note = "") {
  if (!Array.isArray(order.statusHistory)) {
    order.statusHistory = [];
  }

  order.statusHistory.push({
    status,
    changedAt: new Date(),
    note,
  });
}

// Request remote XPay cancellation after the database transaction succeeds.
async function requestXPayCancellation(order) {
  if (
    order.payment?.method !== "XPay" ||
    !order.payment?.xpayPaymentId
  ) {
    return order;
  }

  try {
    // Lazy loading avoids a circular dependency:
    // orderExpirationService imports restoreOrderStock from this controller.
    const {
      processXPayCancellation,
    } = require("../services/orderExpirationService");

    await processXPayCancellation(order._id);
  } catch (error) {
    // The order cancellation remains successful.
    // The expiration scheduler can retry the remote cancellation later.
    console.error(
      `Could not request XPay cancellation for order ${order._id}:`,
      error.message,
    );
  }

  // Refresh the cancellation outcome, but do not report a failed cancellation
  // transaction when this best-effort post-commit read is unavailable.
  try {
    return (await Order.findById(order._id)) || order;
  } catch (error) {
    console.error(
      `Order ${order._id} was cancelled, but its response state could not be refreshed:`,
      error.message,
    );
    return order;
  }
}

async function restoreOrderStock(order, session) {
  const release = await Order.updateOne(
    { _id: order._id, inventoryReleased: false },
    { $set: { inventoryReleased: true } },
    { session },
  );

  if (release.modifiedCount === 0) return false;

  for (const [
    ingredientId,
    ingredient,
  ] of getInventoryRequirements(order.items)) {
    const result = await Topping.updateOne(
      { _id: ingredientId },
      { $inc: { stock: ingredient.quantity } },
      { session },
    );

    if (result.matchedCount === 0) {
      throw new AppError(
        `Cannot restore stock for ingredient: ${ingredient.name}`,
        500,
      );
    }
  }

  order.inventoryReleased = true;
  return true;
}

// Re-reserve inventory for an expired order only while its release marker can
// be atomically claimed. The caller must run this in the payment transaction.
async function reserveExpiredOrderStock(order, session) {
  const claim = await Order.updateOne(
    {
      _id: order._id,
      orderStatus: "expired",
      inventoryReleased: true,
      "payment.status": { $in: ["pending", "failed"] },
    },
    { $set: { inventoryReleased: false } },
    { session },
  );

  if (claim.modifiedCount === 0) return false;

  const reserved = [];
  for (const [ingredientId, ingredient] of getInventoryRequirements(order.items)) {
    const result = await Topping.updateOne(
      {
        _id: ingredientId,
        isAvailable: true,
        stock: { $gte: ingredient.quantity },
      },
      { $inc: { stock: -ingredient.quantity } },
      { session },
    );

    if (result.modifiedCount === 0) {
      for (const item of reserved) {
        const restored = await Topping.updateOne(
          { _id: item.ingredientId },
          { $inc: { stock: item.quantity } },
          { session },
        );
        if (restored.modifiedCount === 0) {
          throw new AppError("Could not roll back partial inventory reservation", 500);
        }
      }
      const release = await Order.updateOne(
        { _id: order._id, orderStatus: "expired", inventoryReleased: false },
        { $set: { inventoryReleased: true } },
        { session },
      );
      if (release.modifiedCount === 0) {
        throw new AppError("Could not release failed inventory recovery claim", 500);
      }
      order.inventoryReleased = true;
      return false;
    }
    reserved.push({ ingredientId, quantity: ingredient.quantity });
  }

  order.inventoryReleased = false;
  return true;
}

// 1. Create a new order
async function createOrder(req, res, next) {
  let session;

  try {
    const { items, deliveryAddress } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return next(
        new AppError(
          "Order must contain at least one item",
          400,
        ),
      );
    }

    if (
      !deliveryAddress ||
      typeof deliveryAddress !== "object" ||
      Array.isArray(deliveryAddress)
    ) {
      return next(
        new AppError("Delivery address is required", 400),
      );
    }

    const normalizedPhone = normalizePhoneNumber(deliveryAddress.phone);
    if (!normalizedPhone) {
      return next(new AppError("Enter a valid phone number (7 to 15 digits, with optional + and spaces or hyphens).", 400));
    }
    deliveryAddress.phone = normalizedPhone;

    for (const item of items) {
      if (
        !item ||
        typeof item !== "object" ||
        Array.isArray(item)
      ) {
        return next(
          new AppError("Invalid order item", 400),
        );
      }

      if (!isValidId(item.pizzaId)) {
        return next(new AppError("Invalid pizza ID", 400));
      }

      if (!isValidId(item.sizeId)) {
        return next(
          new AppError("Invalid pizza size ID", 400),
        );
      }

      if (!isValidId(item.baseId)) {
        return next(new AppError("Invalid base ID", 400));
      }

      if (!isValidId(item.sauceId)) {
        return next(new AppError("Invalid sauce ID", 400));
      }

      if (
        item.cheeseId !== NO_CHEESE_ID &&
        !isValidId(item.cheeseId)
      ) {
        return next(new AppError("Invalid cheese ID", 400));
      }

      if (
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > 100
      ) {
        return next(
          new AppError(
            "Item quantity must be between 1 and 100",
            400,
          ),
        );
      }

      if (
        item.vegetableIds !== undefined &&
        !Array.isArray(item.vegetableIds)
      ) {
        return next(
          new AppError(
            "Vegetable IDs must be an array",
            400,
          ),
        );
      }

      const vegetableIds = item.vegetableIds || [];

      for (const vegetableId of vegetableIds) {
        if (!isValidId(vegetableId)) {
          return next(
            new AppError("Invalid vegetable ID", 400),
          );
        }
      }

      const selectedIds = [
        item.baseId,
        item.sauceId,
        ...(item.cheeseId !== NO_CHEESE_ID
          ? [item.cheeseId]
          : []),
        ...vegetableIds,
      ].map((id) => id.toString());

      if (
        new Set(selectedIds).size !== selectedIds.length
      ) {
        return next(
          new AppError(
            "Duplicate ingredients are not allowed in the same item",
            400,
          ),
        );
      }
    }

    session = await mongoose.startSession();

    let createdOrder;

    await session.withTransaction(async () => {
      const orderItems = [];
      const stockRequirements = new Map();

      for (const item of items) {
        const pizza = await Pizza.findOne({
          _id: item.pizzaId,
          isAvailable: true,
        }).session(session);

        if (!pizza) {
          throw new AppError(
            "Pizza not found or unavailable",
            400,
          );
        }

        const size = await PizzaSize.findOne({
          _id: item.sizeId,
          isAvailable: true,
        }).session(session);

        if (!size) {
          throw new AppError(
            "Pizza size not found or unavailable",
            400,
          );
        }

        const vegetableIds = item.vegetableIds || [];

        const selectedIngredients = [
          { id: item.baseId, category: "base" },
          { id: item.sauceId, category: "sauce" },
          ...(item.cheeseId !== NO_CHEESE_ID
            ? [{ id: item.cheeseId, category: "cheese" }]
            : []),
          ...vegetableIds.map((id) => ({
            id,
            category: "vegetable",
          })),
        ];

        const ingredientIds = selectedIngredients.map(
          (ingredient) => ingredient.id,
        );

        const ingredients = await Topping.find({
          _id: { $in: ingredientIds },
          isAvailable: true,
        }).session(session);

        const ingredientMap = new Map(
          ingredients.map((ingredient) => [
            ingredient._id.toString(),
            ingredient,
          ]),
        );

        const ingredientSnapshots = {
          cheese: null,
          vegetables: [],
        };

        for (const selected of selectedIngredients) {
          const ingredient = ingredientMap.get(
            selected.id.toString(),
          );

          if (!ingredient) {
            throw new AppError(
              `${selected.category} not found or unavailable`,
              400,
            );
          }

          if (ingredient.category !== selected.category) {
            throw new AppError(
              `Selected ingredient is not a valid ${selected.category}`,
              400,
            );
          }

          const snapshot = {
            ingredientId: ingredient._id,
            name: ingredient.name,
            category: ingredient.category,
            price: ingredient.price,
            quantity: 1,
            subtotal: roundMoney(ingredient.price),
          };

          if (selected.category === "vegetable") {
            ingredientSnapshots.vegetables.push(snapshot);
          } else {
            ingredientSnapshots[selected.category] =
              snapshot;
          }

          const ingredientId = ingredient._id.toString();

          stockRequirements.set(ingredientId, {
            name: ingredient.name,
            requiredStock:
              (stockRequirements.get(ingredientId)
                ?.requiredStock || 0) + item.quantity,
          });
        }

        const ingredientsTotal = roundMoney(
          ingredientSnapshots.base.subtotal +
            ingredientSnapshots.sauce.subtotal +
            (ingredientSnapshots.cheese?.subtotal || 0) +
            ingredientSnapshots.vegetables.reduce(
              (total, vegetable) =>
                total + vegetable.subtotal,
              0,
            ),
        );

        const unitPrice = roundMoney(
          pizza.basePrice * size.priceMultiplier +
            ingredientsTotal,
        );

        const itemSubtotal = roundMoney(
          unitPrice * item.quantity,
        );

        orderItems.push({
          pizza: {
            pizzaId: pizza._id,
            name: pizza.name,
            basePrice: pizza.basePrice,
          },
          size: {
            sizeId: size._id,
            name: size.name,
            priceMultiplier: size.priceMultiplier,
          },
          base: ingredientSnapshots.base,
          sauce: ingredientSnapshots.sauce,
          cheese: ingredientSnapshots.cheese,
          vegetables: ingredientSnapshots.vegetables,
          quantity: item.quantity,
          unitPrice,
          subtotal: itemSubtotal,
        });
      }

      // Deduct ingredient stock safely
      for (const [
        ingredientId,
        requirement,
      ] of stockRequirements) {
        const updatedIngredient =
          await Topping.findOneAndUpdate(
            {
              _id: ingredientId,
              isAvailable: true,
              stock: { $gte: requirement.requiredStock },
            },
            {
              $inc: {
                stock: -requirement.requiredStock,
              },
            },
            {
              new: true,
              session,
            },
          );

        if (!updatedIngredient) {
          throw new AppError(
            `Insufficient stock for ingredient: ${requirement.name}`,
            400,
          );
        }
      }

      const subtotal = roundMoney(
        orderItems.reduce(
          (total, item) => total + item.subtotal,
          0,
        ),
      );

      const deliveryFee = 0;
      const totalPrice = roundMoney(subtotal + deliveryFee);

      const [order] = await Order.create(
        [
          {
            user: req.user._id,
            items: orderItems,
            deliveryAddress,
            pricing: {
              subtotal,
              deliveryFee,
              totalPrice,
            },
            orderStatus: "pending",
            statusHistory: [
              {
                status: "pending",
                changedAt: new Date(),
                note: "Order placed successfully",
              },
            ],
          },
        ],
        { session },
      );

      createdOrder = order;
    });

    res.status(201).json({
      success: true,
      message: "Order created successfully",
      data: {
        order: createdOrder,
      },
    });
  } catch (error) {
    next(error);
  } finally {
    if (session) {
      await session.endSession();
    }
  }
}

// 2. Get all orders belonging to the logged-in customer
async function getMyOrders(req, res, next) {
  try {
    const { page, limit, skip } = getPagination(req.query);

    const filter = {
      user: req.user._id,
    };

    if (req.query.status) {
      if (!ORDER_STATUSES.includes(req.query.status)) {
        return next(
          new AppError("Invalid order status", 400),
        );
      }

      filter.orderStatus = req.query.status;
    }

    const [orders, totalResults] = await Promise.all([
      Order.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),

      Order.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      results: orders.length,
      pagination: {
        page,
        limit,
        totalResults,
        totalPages: Math.ceil(totalResults / limit),
      },
      data: {
        orders,
      },
    });
  } catch (error) {
    next(error);
  }
}

// 3. Get one order belonging to the logged-in customer
async function getMyOrder(req, res, next) {
  try {
    const { orderId } = req.params;

    if (!isValidId(orderId)) {
      return next(new AppError("Invalid order ID", 400));
    }

    const order = await Order.findOne({
      _id: orderId,
      user: req.user._id,
    });

    if (!order) {
      return next(new AppError("Order not found", 404));
    }

    res.status(200).json({
      success: true,
      data: {
        order,
      },
    });
  } catch (error) {
    next(error);
  }
}

async function getMyOrderTracking(req, res, next) {
  try {
    const { orderId } = req.params;

    if (!isValidId(orderId)) {
      return next(new AppError("Invalid order ID", 400));
    }

    const order = await Order.findOne({
      _id: orderId,
      user: req.user._id,
    });

    if (!order) {
      return next(new AppError("Order not found", 404));
    }

    res.status(200).json({
      success: true,
      data: {
        tracking: getTracking(order),
      },
    });
  } catch (error) {
    next(error);
  }
}

// 4. Cancel an order belonging to the logged-in customer
async function cancelMyOrder(req, res, next) {
  let session;

  try {
    const { orderId } = req.params;

    if (!isValidId(orderId)) {
      return next(new AppError("Invalid order ID", 400));
    }

    session = await mongoose.startSession();

    let cancelledOrder;

    await session.withTransaction(async () => {
      const order = await Order.findOne({
        _id: orderId,
        user: req.user._id,
      }).session(session);

      if (!order) {
        throw new AppError("Order not found", 404);
      }

      if (order.orderStatus !== "pending") {
        throw new AppError(
          "Only pending orders can be cancelled by the customer",
          400,
        );
      }

      if (order.payment.status === "paid") {
        throw new AppError(
          "This order requires a refund before cancellation",
          400,
        );
      }

      await restoreOrderStock(order, session);

      order.orderStatus = "cancelled";

      addStatusHistory(
        order,
        "cancelled",
        "Order cancelled by customer",
      );

      await order.save({ session });

      cancelledOrder = order;
    });

    // Remote XPay cancellation happens only after the transaction commits.
    cancelledOrder = await requestXPayCancellation(cancelledOrder);

    res.status(200).json({
      success: true,
      message: "Order cancelled successfully",
      data: {
        order: cancelledOrder,
      },
    });
  } catch (error) {
    next(error);
  } finally {
    if (session) {
      await session.endSession();
    }
  }
}

// 5. Get all orders (Admin)
async function getAllOrders(req, res, next) {
  try {
    const { page, limit, skip } = getPagination(req.query);

    const filter = {};

    if (req.query.status) {
      if (!ORDER_STATUSES.includes(req.query.status)) {
        return next(
          new AppError("Invalid order status", 400),
        );
      }

      filter.orderStatus = req.query.status;
    }

    const [orders, totalResults] = await Promise.all([
      Order.find(filter)
        .populate("user", "name email")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),

      Order.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      results: orders.length,
      pagination: {
        page,
        limit,
        totalResults,
        totalPages: Math.ceil(totalResults / limit),
      },
      data: {
        orders,
      },
    });
  } catch (error) {
    next(error);
  }
}

// 6. Get any order by ID (Admin)
async function getOrderById(req, res, next) {
  try {
    const { orderId } = req.params;

    if (!isValidId(orderId)) {
      return next(new AppError("Invalid order ID", 400));
    }

    const order = await Order.findById(orderId).populate(
      "user",
      "name email",
    );

    if (!order) {
      return next(new AppError("Order not found", 404));
    }

    res.status(200).json({
      success: true,
      data: {
        order,
      },
    });
  } catch (error) {
    next(error);
  }
}

// 7. Update order status (Admin)
async function updateOrderStatus(req, res, next) {
  let session;

  try {
    const { orderId } = req.params;
    const { orderStatus, note } = req.body;

    if (!isValidId(orderId)) {
      return next(new AppError("Invalid order ID", 400));
    }

    if (!ORDER_STATUSES.includes(orderStatus)) {
      return next(
        new AppError("Invalid order status", 400),
      );
    }

    if (
      note !== undefined &&
      (typeof note !== "string" || note.trim().length > 200)
    ) {
      return next(
        new AppError(
          "Status note must be a string with a maximum of 200 characters",
          400,
        ),
      );
    }

    session = await mongoose.startSession();

    let updatedOrder;

    await session.withTransaction(async () => {
      const order =
        await Order.findById(orderId).session(session);

      if (!order) {
        throw new AppError("Order not found", 404);
      }

      const allowedStatuses =
        ALLOWED_STATUS_TRANSITIONS[order.orderStatus];

      if (!allowedStatuses.includes(orderStatus)) {
        throw new AppError(
          `Cannot change order status from ${order.orderStatus} to ${orderStatus}`,
          400,
        );
      }

      if (["cancelled", "expired"].includes(orderStatus)) {
        if (order.payment.status === "paid") {
          throw new AppError(
            "A refund must be processed before releasing inventory for a paid order",
            400,
          );
        }

        await restoreOrderStock(order, session);
      } else if (
        order.payment.status !== "paid" &&
        (process.env.NODE_ENV === "production" ||
          process.env.ALLOW_UNPAID_ORDER_PROCESSING !==
            "true")
      ) {
        throw new AppError(
          "Payment integration is pending. Unpaid order processing is available only when ALLOW_UNPAID_ORDER_PROCESSING=true outside production.",
          503,
        );
      }

      order.orderStatus = orderStatus;

      addStatusHistory(
        order,
        orderStatus,
        note?.trim() ||
          `Order status changed to ${orderStatus}`,
      );

      await order.save({ session });

      updatedOrder = order;
    });

    // Request remote cancellation only for terminal cancellation statuses.
    if (["cancelled", "expired"].includes(orderStatus)) {
      updatedOrder = await requestXPayCancellation(updatedOrder);
    }

    res.status(200).json({
      success: true,
      message: "Order status updated successfully",
      data: {
        order: updatedOrder,
      },
    });
  } catch (error) {
    next(error);
  } finally {
    if (session) {
      await session.endSession();
    }
  }
}

module.exports = {
  createOrder,
  getMyOrders,
  getMyOrder,
  getMyOrderTracking,
  cancelMyOrder,
  getAllOrders,
  getOrderById,
  updateOrderStatus,
  ALLOWED_STATUS_TRANSITIONS,
  restoreOrderStock,
  reserveExpiredOrderStock,
};
