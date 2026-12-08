const mongoose = require("mongoose");
const PaymentWebhookEvent = require("../models/PaymentWebhookEvent");

let connectionPromise = null;
let connectionPromiseDefersInitialization = false;
let connectionWasDeferred = false;

function connectDB({ deferInitialization = false } = {}) {
  if (mongoose.connection.readyState === 1) {
    if (deferInitialization) return Promise.resolve(mongoose.connection);
    const initializeWebhookIndex = connectionWasDeferred
      ? PaymentWebhookEvent.createIndexes()
      : PaymentWebhookEvent.init();
    return initializeWebhookIndex.then(() => mongoose.connection);
  }

  if (connectionPromise) {
    if (deferInitialization && !connectionPromiseDefersInitialization) {
      return Promise.reject(new Error("A verified deferred connection is required for this operation."));
    }
    if (!deferInitialization && connectionPromiseDefersInitialization) {
      return connectionPromise
        .then(() => PaymentWebhookEvent.createIndexes())
        .then(() => mongoose.connection);
    }
    return connectionPromise;
  }

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    return Promise.reject(
      new Error("MONGODB_URI is missing from environment variables"),
    );
  }

  const connectionOptions = {
    maxPoolSize: 5,
    serverSelectionTimeoutMS: 10000,
  };
  // The manually run demo seed must verify the live database and cluster
  // before Mongoose can create collections or indexes as models initialize.
  if (deferInitialization) {
    connectionOptions.autoCreate = false;
    connectionOptions.autoIndex = false;
    connectionOptions.autoSearchIndex = false;
  }

  connectionPromiseDefersInitialization = deferInitialization;
  connectionPromise = mongoose
    .connect(uri, connectionOptions)
    .then(() => {
      if (deferInitialization) {
        connectionWasDeferred = true;
        return mongoose.connection;
      }
      connectionWasDeferred = false;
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
      connectionPromiseDefersInitialization = false;
    });

  return connectionPromise;
}

module.exports = connectDB;
