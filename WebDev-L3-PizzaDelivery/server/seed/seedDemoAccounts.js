const { StringDecoder } = require("node:string_decoder");
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const configureLocalDns = require("../config/localDns");
const User = require("../models/User");
const PaymentWebhookEvent = require("../models/PaymentWebhookEvent");

const REQUIRED_DATABASE = "pizza_delivery";
const SAFE_SEED_ERROR_CODES = new Set([
  "INTERACTIVE_TERMINAL_REQUIRED",
  "INVALID_DATABASE_URI",
  "WRONG_DATABASE",
  "EXPECTED_CLUSTER_REQUIRED",
  "FRESH_CONNECTION_REQUIRED",
  "INVALID_PASSWORD_INPUT",
  "PASSWORDS_MUST_DIFFER",
  "CLUSTER_IDENTITY_UNVERIFIED",
  "WRONG_CLUSTER",
  "EMAIL_COLLISION",
]);
const SAFE_ERROR_CLASSES = new Set([
  "AssertionError",
  "Error",
  "MongoAPIError",
  "MongoNetworkError",
  "MongoNetworkTimeoutError",
  "MongoNotConnectedError",
  "MongoParseError",
  "MongoPoolClosedError",
  "MongoRuntimeError",
  "MongoServerError",
  "MongoServerSelectionError",
  "MongooseServerSelectionError",
  "MongoTopologyClosedError",
  "MongooseError",
  "RangeError",
  "SeedAbortError",
  "SyntaxError",
  "TypeError",
]);
const SAFE_EXTERNAL_ERROR_CODES = new Set([
  "EACCES",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "EPIPE",
  "ETIMEDOUT",
  "ERR_ASSERTION",
  "ERR_INVALID_ARG_TYPE",
  "ERR_INVALID_URL",
  "ERR_OUT_OF_RANGE",
  "ENETUNREACH",
  "ENOENT",
  "ENOTFOUND",
]);
const ACCOUNT_DEFINITIONS = Object.freeze([
  Object.freeze({
    name: "Customer Demo",
    email: "demo-customer@pizza-delivery.com",
    role: "customer",
    isEmailVerified: true,
  }),
  Object.freeze({
    name: "Admin Demo",
    email: "demo-admin@pizza-delivery.com",
    role: "demoAdmin",
    isEmailVerified: true,
  }),
]);

class SeedAbortError extends Error {
  constructor(code, collisions = []) {
    super("Demo account seeding stopped safely.");
    this.name = "SeedAbortError";
    this.code = code;
    this.collisions = collisions;
  }
}

function safeFailureDiagnostic(phase, error) {
  let category = "unexpected_error";
  let code = "UNCLASSIFIED";
  if (error instanceof SeedAbortError) {
    category = "seed_guard";
    code = SAFE_SEED_ERROR_CODES.has(error.code) ? error.code : "UNKNOWN_SEED_GUARD";
  } else if (Number.isSafeInteger(error?.code)) {
    category = "coded_error";
    code = `NUMBER_${error.code}`;
  } else if (typeof error?.code === "string" && SAFE_EXTERNAL_ERROR_CODES.has(error.code)) {
    category = "coded_error";
    code = error.code;
  }

  const errorClass = SAFE_ERROR_CLASSES.has(error?.constructor?.name)
    ? error.constructor.name
    : "OtherError";
  return `Demo account seed failure: phase=${phase}; category=${category}; code=${code}; error=${errorClass}`;
}

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function assertDatabaseUri(uri, requiredDatabase = REQUIRED_DATABASE) {
  let databaseName;
  try {
    const parsed = new URL(uri);
    databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, "").split("/")[0]);
  } catch {
    throw new SeedAbortError("INVALID_DATABASE_URI");
  }
  if (databaseName !== requiredDatabase) {
    throw new SeedAbortError("WRONG_DATABASE");
  }
}

function normalizeClusterHost(host) {
  return typeof host === "string" ? host.trim().toLowerCase().replace(/\.$/, "") : "";
}

function isSafeClusterHost(host) {
  if (!host || /[\s/@:?#]/.test(host)) return false;
  try {
    const parsed = new URL(`mongodb+srv://${host}/`);
    return parsed.hostname === host && parsed.username === "" && parsed.password === "";
  } catch {
    return false;
  }
}

function assertExpectedCluster(connection, expectedClusterHost) {
  const expected = normalizeClusterHost(expectedClusterHost);
  if (!isSafeClusterHost(expected)) {
    throw new SeedAbortError("EXPECTED_CLUSTER_REQUIRED");
  }

  const client = connection?.client || connection?.getClient?.();
  const actual = normalizeClusterHost(client?.options?.srvHost);
  const servers = client?.topology?.description?.servers;
  if (!actual || !(servers instanceof Map) || servers.size === 0) {
    throw new SeedAbortError("CLUSTER_IDENTITY_UNVERIFIED");
  }
  if (actual !== expected) {
    throw new SeedAbortError("WRONG_CLUSTER");
  }
}

async function initializeSeedIndexes(UserModel = User, WebhookModel = PaymentWebhookEvent) {
  // `deferInitialization` disables Mongoose's automatic collection/index work
  // during connect. Create the required collections and indexes only after
  // the live database and cluster have both passed their guards.
  await Promise.all([UserModel.createCollection(), WebhookModel.createCollection()]);
  await Promise.all([UserModel.createIndexes(), WebhookModel.createIndexes()]);
}

async function validatePassword(password, definition, UserModel) {
  if (typeof password !== "string" || Array.from(password).length < 12) {
    return false;
  }

  const characterClasses = [/[a-z]/.test(password), /[A-Z]/.test(password), /[0-9]/.test(password), /[^A-Za-z0-9]/.test(password)];
  if (characterClasses.filter(Boolean).length < 3) return false;

  const candidate = new UserModel({
    ...definition,
    email: normalizeEmail(definition.email),
    password,
  });
  try {
    await candidate.validate();
    return true;
  } catch {
    return false;
  } finally {
    candidate.password = "";
  }
}

function readHidden(prompt, input = process.stdin, output = process.stdout) {
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== "function") {
    return Promise.reject(new Error("A terminal with hidden password input is required."));
  }

  return new Promise((resolve, reject) => {
    const previousRawMode = input.isRaw;
    const decoder = new StringDecoder("utf8");
    let value = "";
    let finished = false;

    const cleanup = (error) => {
      if (finished) return;
      finished = true;
      input.removeListener("data", onData);
      input.removeListener("error", onError);
      input.removeListener("end", onEnd);
      try {
        input.setRawMode(Boolean(previousRawMode));
      } catch {
        // Preserve the original prompt result while attempting terminal restore.
      }
      input.pause();
      output.write("\n");
      if (error) {
        value = "";
        reject(error);
      } else {
        const result = value;
        value = "";
        resolve(result);
      }
    };

    const onError = () => cleanup(new Error("Hidden password input failed."));
    const onEnd = () => cleanup(new Error("Hidden password input ended unexpectedly."));
    const onData = (chunk) => {
      const text = decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      for (const character of text) {
        const code = character.codePointAt(0);
        if (code === 3 || code === 4) {
          cleanup(new Error("Password entry was cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          return;
        }
        if (code === 8 || code === 127) {
          value = Array.from(value).slice(0, -1).join("");
        } else if (code >= 32 && code !== 127) {
          value += character;
        }
      }
    };

    try {
      output.write(prompt);
      input.setRawMode(true);
      input.on("data", onData);
      input.once("error", onError);
      input.once("end", onEnd);
      input.resume();
    } catch {
      cleanup(new Error("Hidden password input is unavailable."));
    }
  });
}

async function promptForOnePassword(definition, UserModel, io) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let password = await readHidden(`Enter ${definition.name} password: `, io.input, io.output);
    let confirmation;
    try {
      confirmation = await readHidden(`Confirm ${definition.name} password: `, io.input, io.output);
    } catch (error) {
      password = "";
      throw error;
    }
    const matches = password === confirmation;
    const valid = matches && await validatePassword(password, definition, UserModel);
    confirmation = "";

    if (valid) {
      const accepted = password;
      password = "";
      return accepted;
    }

    password = "";
    io.output.write(matches
      ? "Password must be at least 12 characters and use at least three character types. Try again.\n"
      : "Passwords did not match. Try again.\n");
  }

  throw new Error("Password requirements were not met.");
}

async function promptForPasswords(UserModel = User, io = { input: process.stdin, output: process.stdout }) {
  let customerPassword = await promptForOnePassword(ACCOUNT_DEFINITIONS[0], UserModel, io);
  let adminPassword = "";
  try {
    adminPassword = await promptForOnePassword(ACCOUNT_DEFINITIONS[1], UserModel, io);
    if (customerPassword === adminPassword) {
      throw new Error("The two account passwords must be different.");
    }
    return [customerPassword, adminPassword];
  } catch {
    customerPassword = "";
    adminPassword = "";
    throw new Error("Both account passwords must be entered and must differ.");
  }
}

async function connectWithoutSensitiveErrorOutput(connect) {
  const originalError = console.error;
  console.error = () => {};
  try {
    return await connect();
  } finally {
    console.error = originalError;
  }
}

async function seedDemoAccounts({
  mongoose: mongooseInstance = mongoose,
  User: UserModel = User,
  connect = connectDB,
  promptPasswords: getPasswords = promptForPasswords,
  logger = console,
  requiredDatabase = REQUIRED_DATABASE,
  expectedClusterHost = process.env.DEMO_ACCOUNTS_EXPECTED_CLUSTER_HOST,
  initializeIndexes = () => initializeSeedIndexes(UserModel),
  input = process.stdin,
  output = process.stdout,
  databaseUri = process.env.MONGODB_URI,
} = {}) {
  let passwords = [];
  let connected = false;
  let connectionAttempted = false;
  let collisions = [];
  let transactionStarted = false;
  let transactionCallbackFinished = false;
  let transactionCommitted = false;
  let phase = "Preflight checks";

  try {
    if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== "function") {
      throw new SeedAbortError("INTERACTIVE_TERMINAL_REQUIRED");
    }
    assertDatabaseUri(databaseUri, requiredDatabase);
    if (!isSafeClusterHost(normalizeClusterHost(expectedClusterHost))) {
      throw new SeedAbortError("EXPECTED_CLUSTER_REQUIRED");
    }
    if (mongooseInstance.connection.readyState !== 0) {
      throw new SeedAbortError("FRESH_CONNECTION_REQUIRED");
    }

    phase = "Password validation";
    passwords = await getPasswords(UserModel, { input, output });
    if (!Array.isArray(passwords) || passwords.length !== ACCOUNT_DEFINITIONS.length) {
      throw new SeedAbortError("INVALID_PASSWORD_INPUT");
    }
    for (let index = 0; index < ACCOUNT_DEFINITIONS.length; index++) {
      if (!await validatePassword(passwords[index], ACCOUNT_DEFINITIONS[index], UserModel)) {
        throw new SeedAbortError("INVALID_PASSWORD_INPUT");
      }
    }
    if (passwords[0] === passwords[1]) {
      throw new SeedAbortError("PASSWORDS_MUST_DIFFER");
    }

    phase = "MongoDB connection";
    connectionAttempted = true;
    const connection = await connectWithoutSensitiveErrorOutput(() => connect({ deferInitialization: true }));
    connected = true;
    phase = "Database name verification";
    if (connection?.name !== requiredDatabase) {
      throw new SeedAbortError("WRONG_DATABASE");
    }
    phase = "Cluster identity verification";
    assertExpectedCluster(connection, expectedClusterHost);
    phase = "Collection and index initialization";
    await initializeIndexes();

    phase = "MongoDB session startup";
    const session = await mongooseInstance.startSession();
    try {
      phase = "Transaction execution";
      transactionStarted = true;
      await session.withTransaction(async () => {
        const emails = ACCOUNT_DEFINITIONS.map(({ email }) => normalizeEmail(email));
        const existingUsers = await UserModel.find({ email: { $in: emails } })
          .session(session)
          .select("email role");
        collisions = existingUsers.map((user) => normalizeEmail(user.email));
        if (collisions.length) {
          throw new SeedAbortError("EMAIL_COLLISION", collisions);
        }

        for (let index = 0; index < ACCOUNT_DEFINITIONS.length; index++) {
          const user = new UserModel({
            ...ACCOUNT_DEFINITIONS[index],
            email: emails[index],
            password: passwords[index],
          });
          try {
            await user.save({ session });
          } finally {
            user.password = "";
          }
        }
        transactionCallbackFinished = true;
      });
      transactionCommitted = true;
    } finally {
      try {
        await session.endSession();
      } catch {
        // Session cleanup errors must not expose driver details or change the transaction result.
      }
    }

    for (const account of ACCOUNT_DEFINITIONS) {
      logger.log(`${account.name} (${account.role}): created`);
    }
    return { status: "created" };
  } catch (error) {
    const code = error instanceof SeedAbortError ? error.code : "SEED_FAILED";
    for (const account of ACCOUNT_DEFINITIONS) {
      const email = normalizeEmail(account.email);
      const status = code === "EMAIL_COLLISION" && collisions.includes(email)
        ? "already-exists; no changes made"
        : transactionCommitted
          ? "created"
          : transactionStarted && transactionCallbackFinished
            ? "failed; transaction outcome unconfirmed"
            : transactionStarted
              ? "failed; transaction aborted"
              : "failed; not created";
      logger.error(`${account.name} (${account.role}): ${status}`);
    }
    logger.error(safeFailureDiagnostic(phase, error));
    throw new SeedAbortError(code, collisions);
  } finally {
    passwords.fill("");
    if (connectionAttempted || connected || mongooseInstance.connection.readyState !== 0) {
      try {
        await mongooseInstance.disconnect();
      } catch {
        // Never expose connection details or driver errors in seed output.
      }
    }
  }
}

async function main({
  loadEnvironment = () => require("dotenv").config(),
  configureDns = configureLocalDns,
  runSeed = seedDemoAccounts,
} = {}) {
  loadEnvironment();
  configureDns({ isLocalStartup: true });
  await runSeed();
}

if (require.main === module) {
  main().catch(() => {
    process.exitCode = 1;
  });
}

module.exports = {
  ACCOUNT_DEFINITIONS,
  REQUIRED_DATABASE,
  normalizeEmail,
  validatePassword,
  normalizeClusterHost,
  isSafeClusterHost,
  assertExpectedCluster,
  initializeSeedIndexes,
  readHidden,
  promptForPasswords,
  main,
  seedDemoAccounts,
};
