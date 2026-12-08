const test = require("node:test");
const assert = require("node:assert/strict");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function loadConnectDB(t, { connect, init }) {
  const mongoose = require("mongoose");
  const PaymentWebhookEvent = require("../models/PaymentWebhookEvent");
  const dbPath = require.resolve("../config/db");
  const originalConnect = mongoose.connect;
  const originalInit = PaymentWebhookEvent.init;
  const originalUri = process.env.MONGODB_URI;

  mongoose.connect = connect;
  PaymentWebhookEvent.init = init;
  process.env.MONGODB_URI = "mongodb://unit-test.invalid/test";
  delete require.cache[dbPath];

  t.after(() => {
    mongoose.connect = originalConnect;
    PaymentWebhookEvent.init = originalInit;
    if (originalUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = originalUri;
    delete require.cache[dbPath];
  });

  return { connectDB: require(dbPath), mongoose };
}

test("connectDB waits for PaymentWebhookEvent index initialization", async (t) => {
  const initGate = deferred();
  let initialized = false;
  const { connectDB, mongoose } = loadConnectDB(t, {
    connect: async () => mongoose.connection,
    init: () => initGate.promise.then(() => { initialized = true; }),
  });

  let settled = false;
  const readiness = connectDB().then((connection) => {
    settled = true;
    return connection;
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(initialized, false);
  assert.equal(settled, false);

  initGate.resolve();
  assert.equal(await readiness, mongoose.connection);
  assert.equal(initialized, true);
});

test("connectDB rejects when PaymentWebhookEvent index initialization fails", async (t) => {
  const indexError = new Error("unique index build failed");
  const { connectDB } = loadConnectDB(t, {
    connect: async () => ({}),
    init: async () => { throw indexError; },
  });

  await assert.rejects(connectDB(), (error) => error === indexError);
});

test("connectDB caches an in-flight connection and initializes indexes once", async (t) => {
  const connectGate = deferred();
  const initGate = deferred();
  let connectCalls = 0;
  let initCalls = 0;
  const { connectDB, mongoose } = loadConnectDB(t, {
    connect: () => {
      connectCalls++;
      return connectGate.promise;
    },
    init: () => {
      initCalls++;
      return initGate.promise;
    },
  });

  const first = connectDB();
  const second = connectDB();
  assert.equal(second, first);
  assert.equal(connectCalls, 1);

  connectGate.resolve(mongoose.connection);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(initCalls, 1);

  initGate.resolve();
  assert.equal(await first, mongoose.connection);
  assert.equal(await second, mongoose.connection);
});

test("connectDB preserves the already-connected fast path while awaiting model init", async (t) => {
  let connectCalls = 0;
  let initCalls = 0;
  const initGate = deferred();
  const { connectDB, mongoose } = loadConnectDB(t, {
    connect: async () => { connectCalls++; },
    init: () => {
      initCalls++;
      return initGate.promise;
    },
  });
  const previousReadyState = mongoose.connection.readyState;
  mongoose.connection.readyState = 1;
  t.after(() => { mongoose.connection.readyState = previousReadyState; });

  let settled = false;
  const readiness = connectDB().then((connection) => {
    settled = true;
    return connection;
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(connectCalls, 0);
  assert.equal(initCalls, 1);
  assert.equal(settled, false);

  initGate.resolve();
  assert.equal(await readiness, mongoose.connection);
});

test("deferred seed connection suppresses automatic initialization without changing default readiness", async (t) => {
  let receivedOptions;
  let initCalls = 0;
  const { connectDB, mongoose } = loadConnectDB(t, {
    connect: async (_uri, options) => {
      receivedOptions = options;
      return mongoose.connection;
    },
    init: async () => { initCalls++; },
  });

  const connection = await connectDB({ deferInitialization: true });
  assert.equal(connection, mongoose.connection);
  assert.deepEqual(receivedOptions, {
    maxPoolSize: 5,
    serverSelectionTimeoutMS: 10000,
    autoCreate: false,
    autoIndex: false,
    autoSearchIndex: false,
  });
  assert.equal(initCalls, 0);
});
