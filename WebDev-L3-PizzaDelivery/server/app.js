const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");

const errorMiddleware = require("./middleware/errorMiddleware");
const connectDB = require("./config/db");

const healthRoutes = require("./routes/healthRoutes");
const pizzaRoutes = require("./routes/pizzaRoutes");
const pizzaBuilderRoutes = require("./routes/pizzaBuilderRoutes");
const authRoutes = require("./routes/authRoutes");
const orderRoutes = require("./routes/orderRoutes");
const toppingRoutes = require("./routes/toppingRoutes");
const paymentRoutes = require("./routes/paymentRoutes");
const schedulerRoutes = require("./routes/schedulerRoutes");

const app = express();

app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:5173",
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

// Vercel imports the Express app without running the local startup function.
// Connect per request before database-backed routes; keep health and preflight
// responses available without requiring MongoDB.
app.use(async (req, res, next) => {
  const pathname = req.originalUrl.split("?")[0];
  if (
    req.method === "OPTIONS" ||
    pathname === "/api/health" ||
    pathname === "/api/health/"
  ) {
    return next();
  }

  try {
    await connectDB();
    return next();
  } catch {
    return res.status(503).json({
      success: false,
      status: "error",
      message: "Service temporarily unavailable",
    });
  }
});

app.use("/api/scheduler", schedulerRoutes);
app.use("/api/health", healthRoutes);
app.use("/api/pizzas", pizzaRoutes);
app.use("/api/pizza-builder", pizzaBuilderRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/toppings", toppingRoutes);
app.use("/api/payments", paymentRoutes);

app.use(errorMiddleware);

module.exports = app;
