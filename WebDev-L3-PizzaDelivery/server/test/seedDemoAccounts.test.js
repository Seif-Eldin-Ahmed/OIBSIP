const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const User = require("../models/User");
const {
  ACCOUNT_DEFINITIONS,
  REQUIRED_DATABASE,
  assertExpectedCluster,
  readHidden,
  validatePassword,
  seedDemoAccounts,
} = require("../seed/seedDemoAccounts");

const PASSWORDS = ["Customer-S3cret!42", "Admin-S3cret!42"];
const EXPECTED_CLUSTER_HOST = "production-cluster.example.net";

function replace(t, target, key, value) {
  const original = target[key];
  target[key] = value;
  t.after(() => { target[key] = original; });
}

function runSaveHook(user) {
  const passwordHashHook = User.schema.s.hooks._pres
    .get("save")
    .find(({ fn }) => fn.constructor.name === "AsyncFunction");
  assert.ok(passwordHashHook, "User password hashing save hook should be registered");
  return passwordHashHook.fn.call(user);
}

function makeHarness(t, {
  databaseName = REQUIRED_DATABASE,
  existingUsers = [],
  failOnEmail = null,
  connectFailure = null,
} = {}) {
  const inserted = [];
  const attempted = [];
  let transactionCalls = 0;
  let sessionEnded = 0;
  let disconnected = 0;
  let writesBeforeTransaction = 0;

  const session = {
    async withTransaction(callback) {
      transactionCalls++;
      const initialLength = inserted.length;
      try {
        await callback();
      } catch (error) {
        inserted.length = initialLength;
        throw error;
      }
    },
    async endSession() { sessionEnded++; },
  };
  const mongooseMock = {
    connection: {
      name: databaseName,
      readyState: 0,
      client: {
        options: { srvHost: "production-cluster.example.net" },
        topology: { description: { servers: new Map([["node.production-cluster.example.net:27017", {}]]) } },
      },
    },
    async startSession() { return session; },
    async disconnect() { disconnected++; this.connection.readyState = 0; },
  };

  replace(t, User, "find", () => ({
    session(actualSession) {
      assert.equal(actualSession, session);
      return this;
    },
    select(fields) {
      assert.equal(fields, "email role");
      return Promise.resolve(existingUsers);
    },
  }));
  replace(t, User.prototype, "save", async function save({ session: actualSession } = {}) {
    assert.equal(actualSession, session);
    assert.equal(transactionCalls, 1);
    attempted.push(this.email);
    await runSaveHook(this);
    if (failOnEmail === this.email) {
      throw new Error(`mock failure includes sensitive marker ${this.password}`);
    }
    inserted.push({
      name: this.name,
      email: this.email,
      role: this.role,
      isEmailVerified: this.isEmailVerified,
      password: this.password,
    });
  });

  const harness = {
    inserted,
    attempted,
    mongooseMock,
    session,
    databaseUri: "mongodb://unit-test.invalid/pizza_delivery",
    get transactionCalls() { return transactionCalls; },
    get sessionEnded() { return sessionEnded; },
    get disconnected() { return disconnected; },
    get writesBeforeTransaction() { return writesBeforeTransaction; },
    initializeIndexesCalls: 0,
    initializeIndexes: async () => { harness.initializeIndexesCalls++; },
    connect: async (options) => {
      assert.deepEqual(options, { deferInitialization: true });
      if (connectFailure) throw connectFailure;
      mongooseMock.connection.readyState = 1;
      return mongooseMock.connection;
    },
  };
  return harness;
}

function makeLogger() {
  const lines = [];
  return {
    lines,
    log(message) { lines.push(String(message)); },
    error(message) { lines.push(String(message)); },
  };
}

function makeTerminal() {
  return {
    input: { isTTY: true, setRawMode() {} },
    output: { isTTY: true, write() {} },
  };
}

test("fixed account definitions have the required names, emails, roles, and verification state", () => {
  assert.deepEqual(ACCOUNT_DEFINITIONS, [
    {
      name: "Customer Demo",
      email: "demo-customer@pizza-delivery.com",
      role: "customer",
      isEmailVerified: true,
    },
    {
      name: "Admin Demo",
      email: "demo-admin@pizza-delivery.com",
      role: "demoAdmin",
      isEmailVerified: true,
    },
  ]);
  assert.equal(REQUIRED_DATABASE, "pizza_delivery");
});

test("cluster guard requires a verified connected SRV identity matching the explicit expectation", () => {
  const connection = makeHarness({ after() {} }).mongooseMock.connection;
  assert.doesNotThrow(() => assertExpectedCluster(connection, EXPECTED_CLUSTER_HOST));
  assert.throws(() => assertExpectedCluster(connection, undefined), (error) => error.code === "EXPECTED_CLUSTER_REQUIRED");
  assert.throws(() => assertExpectedCluster(connection, "other-cluster.example.net"), (error) => error.code === "WRONG_CLUSTER");
  assert.throws(() => assertExpectedCluster({ name: REQUIRED_DATABASE }, EXPECTED_CLUSTER_HOST), (error) => error.code === "CLUSTER_IDENTITY_UNVERIFIED");
});

test("password validation applies the User model requirement and strong seed policy", async () => {
  assert.equal(await validatePassword(PASSWORDS[0], ACCOUNT_DEFINITIONS[0], User), true);
  assert.equal(await validatePassword("short", ACCOUNT_DEFINITIONS[0], User), false);
  assert.equal(await validatePassword("alllowercasepassword", ACCOUNT_DEFINITIONS[0], User), false);
});

test("creates both users with the model save hook hashing their passwords", async (t) => {
  const harness = makeHarness(t);
  const logger = makeLogger();
  const passwords = [...PASSWORDS];
  const result = await seedDemoAccounts({
    mongoose: harness.mongooseMock,
    User,
    connect: harness.connect,
    databaseUri: harness.databaseUri,
    expectedClusterHost: EXPECTED_CLUSTER_HOST,
    initializeIndexes: harness.initializeIndexes,
    promptPasswords: async () => passwords,
    logger,
    ...makeTerminal(),
  });

  assert.deepEqual(result, { status: "created" });
  assert.equal(harness.transactionCalls, 1);
  assert.equal(harness.initializeIndexesCalls, 1);
  assert.equal(harness.sessionEnded, 1);
  assert.equal(harness.disconnected, 1);
  assert.deepEqual(harness.inserted.map(({ name, email, role, isEmailVerified }) => ({ name, email, role, isEmailVerified })), ACCOUNT_DEFINITIONS);
  for (let index = 0; index < harness.inserted.length; index++) {
    assert.notEqual(harness.inserted[index].password, PASSWORDS[index]);
    assert.equal(await bcrypt.compare(PASSWORDS[index], harness.inserted[index].password), true);
  }
  assert.deepEqual(passwords, ["", ""]);
  assert.deepEqual(logger.lines, [
    "Customer Demo (customer): created",
    "Admin Demo (demoAdmin): created",
  ]);
});

test("an existing email aborts both creates and does not change the existing user", async (t) => {
  const existing = Object.freeze({
    name: "Existing account",
    email: ACCOUNT_DEFINITIONS[1].email,
    role: "admin",
    marker: "unchanged",
  });
  const harness = makeHarness(t, { existingUsers: [existing] });
  const logger = makeLogger();

  await assert.rejects(seedDemoAccounts({
    mongoose: harness.mongooseMock,
    User,
    connect: harness.connect,
    databaseUri: harness.databaseUri,
    expectedClusterHost: EXPECTED_CLUSTER_HOST,
    initializeIndexes: harness.initializeIndexes,
    promptPasswords: async () => [...PASSWORDS],
    logger,
    ...makeTerminal(),
  }), (error) => error.code === "EMAIL_COLLISION");

  assert.equal(harness.attempted.length, 0);
  assert.equal(harness.inserted.length, 0);
  assert.deepEqual(existing, {
    name: "Existing account",
    email: ACCOUNT_DEFINITIONS[1].email,
    role: "admin",
    marker: "unchanged",
  });
  assert.deepEqual(logger.lines, [
    "Customer Demo (customer): failed; transaction aborted",
    "Admin Demo (demoAdmin): already-exists; no changes made",
  ]);
});

test("wrong database name aborts before session creation or writes", async (t) => {
  const harness = makeHarness(t, { databaseName: "another_database" });
  let startSessionCalls = 0;
  harness.mongooseMock.startSession = async () => { startSessionCalls++; return harness.session; };

  await assert.rejects(seedDemoAccounts({
    mongoose: harness.mongooseMock,
    User,
    connect: harness.connect,
    databaseUri: harness.databaseUri,
    expectedClusterHost: EXPECTED_CLUSTER_HOST,
    initializeIndexes: harness.initializeIndexes,
    promptPasswords: async () => [...PASSWORDS],
    logger: makeLogger(),
    ...makeTerminal(),
  }), (error) => error.code === "WRONG_DATABASE");

  assert.equal(startSessionCalls, 0);
  assert.equal(harness.initializeIndexesCalls, 0);
  assert.equal(harness.attempted.length, 0);
  assert.equal(harness.inserted.length, 0);
  assert.equal(harness.disconnected, 1);
});

test("wrong cluster aborts before collection/index initialization and account writes", async (t) => {
  const harness = makeHarness(t);
  await assert.rejects(seedDemoAccounts({
    mongoose: harness.mongooseMock,
    User,
    connect: harness.connect,
    databaseUri: harness.databaseUri,
    expectedClusterHost: "different-cluster.example.net",
    initializeIndexes: harness.initializeIndexes,
    promptPasswords: async () => [...PASSWORDS],
    logger: makeLogger(),
    ...makeTerminal(),
  }), (error) => error.code === "WRONG_CLUSTER");

  assert.equal(harness.initializeIndexesCalls, 0);
  assert.equal(harness.transactionCalls, 0);
  assert.equal(harness.attempted.length, 0);
  assert.equal(harness.disconnected, 1);
});

test("missing expected cluster identity aborts before connecting or initializing indexes", async (t) => {
  const harness = makeHarness(t);
  let connectCalls = 0;
  await assert.rejects(seedDemoAccounts({
    mongoose: harness.mongooseMock,
    User,
    connect: async () => { connectCalls++; return harness.mongooseMock.connection; },
    databaseUri: harness.databaseUri,
    expectedClusterHost: "",
    initializeIndexes: harness.initializeIndexes,
    promptPasswords: async () => [...PASSWORDS],
    logger: makeLogger(),
    ...makeTerminal(),
  }), (error) => error.code === "EXPECTED_CLUSTER_REQUIRED");

  assert.equal(connectCalls, 0);
  assert.equal(harness.initializeIndexesCalls, 0);
  assert.equal(harness.attempted.length, 0);
});

test("a URI naming another database is rejected before any connection attempt", async (t) => {
  const harness = makeHarness(t);
  let connectCalls = 0;
  let passwordPrompts = 0;

  await assert.rejects(seedDemoAccounts({
    mongoose: harness.mongooseMock,
    User,
    connect: async () => { connectCalls++; return harness.connect(); },
    databaseUri: "mongodb://unit-test.invalid/another_database",
    promptPasswords: async () => { passwordPrompts++; return [...PASSWORDS]; },
    logger: makeLogger(),
    ...makeTerminal(),
  }), (error) => error.code === "WRONG_DATABASE");

  assert.equal(connectCalls, 0);
  assert.equal(passwordPrompts, 0);
  assert.equal(harness.attempted.length, 0);
  assert.equal(harness.inserted.length, 0);
});

test("transaction abort leaves neither account when the second save fails", async (t) => {
  const secondEmail = ACCOUNT_DEFINITIONS[1].email;
  const harness = makeHarness(t, { failOnEmail: secondEmail });
  const logger = makeLogger();

  await assert.rejects(seedDemoAccounts({
    mongoose: harness.mongooseMock,
    User,
    connect: harness.connect,
    databaseUri: harness.databaseUri,
    expectedClusterHost: EXPECTED_CLUSTER_HOST,
    initializeIndexes: harness.initializeIndexes,
    promptPasswords: async () => [...PASSWORDS],
    logger,
    ...makeTerminal(),
  }), (error) => error.code === "SEED_FAILED");

  assert.deepEqual(harness.attempted, ACCOUNT_DEFINITIONS.map(({ email }) => email));
  assert.equal(harness.inserted.length, 0);
  assert.equal(harness.sessionEnded, 1);
  assert.ok(logger.lines.every((line) => line.endsWith("failed; transaction aborted")));
});

test("seed output never includes passwords or underlying model errors", async (t) => {
  const harness = makeHarness(t, { failOnEmail: ACCOUNT_DEFINITIONS[1].email });
  const logger = makeLogger();
  const passwords = [...PASSWORDS];

  await assert.rejects(seedDemoAccounts({
    mongoose: harness.mongooseMock,
    User,
    connect: harness.connect,
    databaseUri: harness.databaseUri,
    expectedClusterHost: EXPECTED_CLUSTER_HOST,
    initializeIndexes: harness.initializeIndexes,
    promptPasswords: async () => passwords,
    logger,
    ...makeTerminal(),
  }));

  const output = logger.lines.join("\n");
  for (const secret of PASSWORDS) assert.equal(output.includes(secret), false);
  assert.equal(output.includes("mock failure includes sensitive marker"), false);
  assert.deepEqual(passwords, ["", ""]);
});

test("connection failures cannot print the URI through the existing helper's error logger", async (t) => {
  const harness = makeHarness(t);
  const logger = makeLogger();
  const uri = "mongodb://test-user:test-password@unit-test.invalid/pizza_delivery";
  const consoleErrors = [];
  const originalConsoleError = console.error;
  console.error = (...parts) => consoleErrors.push(parts.join(" "));
  t.after(() => { console.error = originalConsoleError; });

  await assert.rejects(seedDemoAccounts({
    mongoose: harness.mongooseMock,
    User,
    connect: async () => {
      console.error("MongoDB connection failed:", uri);
      throw new Error(uri);
    },
    databaseUri: "mongodb://unit-test.invalid/pizza_delivery",
    expectedClusterHost: EXPECTED_CLUSTER_HOST,
    initializeIndexes: harness.initializeIndexes,
    promptPasswords: async () => [...PASSWORDS],
    logger,
    ...makeTerminal(),
  }));

  assert.deepEqual(consoleErrors, []);
  assert.equal(logger.lines.some((line) => line.includes(uri)), false);
  assert.equal(logger.lines.some((line) => line.includes("test-password")), false);
  assert.equal(harness.disconnected, 1);
});

test("hidden prompt refuses terminals without raw-mode input", async () => {
  const output = { isTTY: false, write() {} };
  await assert.rejects(
    readHidden("Password: ", { isTTY: false }, output),
    /hidden password input is required/i,
  );
});

test("hidden prompts confirm both passwords without echoing typed characters", async () => {
  const entries = [PASSWORDS[0], PASSWORDS[0], PASSWORDS[1], PASSWORDS[1]];
  class MockTerminalInput extends EventEmitter {
    constructor() {
      super();
      this.isTTY = true;
      this.isRaw = false;
      this.rawModes = [];
    }
    setRawMode(enabled) {
      this.isRaw = enabled;
      this.rawModes.push(enabled);
    }
    resume() {
      const next = entries.shift();
      setImmediate(() => this.emit("data", Buffer.from(`${next}\r`)));
    }
    pause() {}
  }
  const input = new MockTerminalInput();
  const output = {
    isTTY: true,
    text: "",
    write(value) { this.text += value; },
  };

  const passwords = await require("../seed/seedDemoAccounts").promptForPasswords(User, { input, output });
  assert.deepEqual(passwords, PASSWORDS);
  assert.equal(output.text.includes(PASSWORDS[0]), false);
  assert.equal(output.text.includes(PASSWORDS[1]), false);
  assert.deepEqual(input.rawModes, [true, false, true, false, true, false, true, false]);
  passwords.fill("");
});
