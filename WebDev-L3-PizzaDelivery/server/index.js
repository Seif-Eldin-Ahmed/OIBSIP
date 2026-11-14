require("dotenv").config();

const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");

const connectDB = require("./config/db");
const errorMiddleware = require("./middleware/errorMiddleware");
const startLowStockScheduler = require("./services/lowStockScheduler");
const startOrderExpirationScheduler = require("./services/orderExpirationScheduler");

const healthRoutes = require("./routes/healthRoutes");
const pizzaRoutes = require("./routes/pizzaRoutes");
const pizzaBuilderRoutes = require("./routes/pizzaBuilderRoutes");
const authRoutes = require("./routes/authRoutes");
const orderRoutes = require("./routes/orderRoutes");
const toppingRoutes = require("./routes/toppingRoutes");
const paymentRoutes = require("./routes/paymentRoutes");

const app = express();
const PORT = process.env.PORT || 5000;

// Middlewares
app.use(
  cors({
    origin:
      process.env.CLIENT_URL || "http://localhost:5173",
    credentials: true,
  }),
);

// Preserve the original request body for XPay webhook signature verification.
app.use(
  express.json({
    verify: (req, res, buffer) => {
      const requestPath = req.originalUrl.split("?")[0];

      if (requestPath === "/api/payments/xpay/webhook") {
        req.rawBody = Buffer.from(buffer);
      }
    },
  }),
);

app.use(cookieParser());

// Routes
app.use("/api/health", healthRoutes);
app.use("/api/pizzas", pizzaRoutes);
app.use("/api/pizza-builder", pizzaBuilderRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/toppings", toppingRoutes);
app.use("/api/payments", paymentRoutes);

// Global Error Middleware
app.use(errorMiddleware);

// Start Server
async function startServer() {
  try {
    await connectDB();

    if (
      process.env.ALLOW_UNPAID_ORDER_PROCESSING ===
        "true" &&
      process.env.NODE_ENV !== "production"
    ) {
      console.warn(
        "Development-only behavior enabled: admin may progress unpaid orders; payment is not verified or recorded as paid.",
      );
    }

    startLowStockScheduler();
    startOrderExpirationScheduler();

    app.listen(PORT, () => {
      console.log(`Server is running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error.message);
    process.exit(1);
  }
}

startServer();
