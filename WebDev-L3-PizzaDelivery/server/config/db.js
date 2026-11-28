const mongoose = require("mongoose");
const PaymentWebhookEvent = require("../models/PaymentWebhookEvent");

let connectionPromise = null;

function connectDB() {
  if (mongoose.connection.readyState === 1) {
    return PaymentWebhookEvent.init().then(() => mongoose.connection);
  }

  if (connectionPromise) {
    return connectionPromise;
  }

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    return Promise.reject(
      new Error("MONGODB_URI is missing from environment variables"),
    );
  }

  connectionPromise = mongoose
    .connect(uri, {
      maxPoolSize: 5,
      serverSelectionTimeoutMS: 10000,
    })
    .then(() => {
      // Keep database readiness closed until the webhook event uniqueness
      // index has finished initializing. Model.init() is idempotent.
      return PaymentWebhookEvent.init();
    })
    .then(() => {
      console.log("MongoDB connected successfully!");
      return mongoose.connection;
    })
    .catch((error) => {
      console.error("MongoDB connection failed:", error.message);
      throw error;
    })
    .finally(() => {
      connectionPromise = null;
    });

  return connectionPromise;
}

module.exports = connectDB;
