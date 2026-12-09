const path = require("node:path");
const dotenv = require("dotenv");

// Keep the established server/.env as the primary local config. Vercel CLI
// credentials can be pulled into a separate ignored file and supplement it.
dotenv.config({ path: path.join(__dirname, ".env"), quiet: true });
dotenv.config({ path: path.join(__dirname, ".env.vercel.local"), override: false, quiet: true });

const configureLocalDns = require("./config/localDns");
configureLocalDns({ isLocalStartup: require.main === module });

const app = require("./app");
// This process-owned startup context stays reliable even when a pulled Vercel
// environment file contains VERCEL=1 during direct local execution.
app.locals.isLocalStartup = require.main === module;
const connectDB = require("./config/db");
const startLowStockScheduler = require("./services/lowStockScheduler");
const startOrderExpirationScheduler = require("./services/orderExpirationScheduler");

const PORT = process.env.PORT || 5000;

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

if (require.main === module) {
  startServer();
}

// Vercel's Express runtime imports this module and needs the app itself.
// Local `node index.js` startup remains handled by the require.main guard.
module.exports = app;
module.exports.startServer = startServer;
