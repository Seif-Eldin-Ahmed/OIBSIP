const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");

const Pizza = require("../models/Pizza");
const User = require("../models/User");
const blobSdk = require("@vercel/blob");
const blobClient = require("@vercel/blob/client");
const pizzaBlobService = require("../services/pizzaBlobService");
const {
  authorizePizzaImageUpload,
  createPizza,
  deletePizza,
  getPizzaImageCallbackUrl,
  getPizzaUploadTokenOptions,
  updatePizza,
  validateUploadPath,
} = require("../controllers/pizzaController");
const { createAccessToken } = require("../utils/tokenService");

function replace(t, target, key, value) {
  const original = target[key];
  target[key] = value;
  t.after(() => { target[key] = original; });
}

function invokeMiddleware(middleware, req) {
  return new Promise((resolve, reject) => {
    try {
      Promise.resolve(middleware(req, {}, (error) => resolve(error))).catch(reject);
    } catch (error) {
      reject(error);
    }
  });
}

function responseCapture() {
  const capture = {};
  return {
    capture,
    res: {
      status(code) { capture.statusCode = code; return this; },
      json(body) { capture.body = body; return this; },
    },
  };
}

function uploadRequest(token, body = { type: "blob.generate-client-token" }) {
  return {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body,
  };
}

test("pizza image upload tokens are limited to supported image extensions and 5 MB", () => {
  const pathname = "pizza-images/123e4567-e89b-42d3-a456-426614174000.webp";
  assert.equal(validateUploadPath(pathname), "image/webp");
  assert.equal(validateUploadPath("pizza-images/123e4567-e89b-42d3-a456-426614174000.jpeg"), "image/jpeg");
  assert.throws(() => validateUploadPath("pizza-images/../../outside.png"), /JPEG, PNG, or WebP/);
  assert.throws(() => validateUploadPath("pizza-images/margherita.gif"), /JPEG, PNG, or WebP/);
  assert.throws(() => validateUploadPath("pizza-images/subdir/photo.png"), /JPEG, PNG, or WebP/);
  assert.throws(() => validateUploadPath("pizza-images/margherita.png"), /randomized pizza image filename/);

  const options = getPizzaUploadTokenOptions("pizza-images/123e4567-e89b-42d3-a456-426614174000.png");
  assert.equal(options.pathname, "pizza-images/123e4567-e89b-42d3-a456-426614174000.png");
  assert.deepEqual(options.operations, ["put"]);
  assert.deepEqual(options.allowedContentTypes, ["image/png"]);
  assert.equal(options.maximumSizeInBytes, 5 * 1024 * 1024);
});

test("local callback URL is accepted during direct startup even with VERCEL=1", (t) => {
  const previous = process.env.VERCEL_BLOB_CALLBACK_URL;
  const previousVercel = process.env.VERCEL;
  const previousEnvironment = process.env.VERCEL_ENV;
  process.env.VERCEL_BLOB_CALLBACK_URL = "https://pizza-tunnel.example.test";
  process.env.VERCEL = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.VERCEL_BLOB_CALLBACK_URL;
    else process.env.VERCEL_BLOB_CALLBACK_URL = previous;
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
    if (previousEnvironment === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousEnvironment;
  });
  assert.equal(getPizzaImageCallbackUrl({ isLocalStartup: true }), "https://pizza-tunnel.example.test/api/pizzas/images/upload");
});

test("local callback override is not accepted in a Vercel deployment", (t) => {
  const previousUrl = process.env.VERCEL_BLOB_CALLBACK_URL;
  const previousVercel = process.env.VERCEL;
  process.env.VERCEL_BLOB_CALLBACK_URL = "https://pizza-tunnel.example.test";
  process.env.VERCEL = "1";
  t.after(() => {
    if (previousUrl === undefined) delete process.env.VERCEL_BLOB_CALLBACK_URL;
    else process.env.VERCEL_BLOB_CALLBACK_URL = previousUrl;
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
  });
  assert.throws(() => getPizzaImageCallbackUrl({ isLocalStartup: false }), /local development only/);
});

test("local callback URL remains required when direct startup has no override", (t) => {
  const previousUrl = process.env.VERCEL_BLOB_CALLBACK_URL;
  process.env.VERCEL_BLOB_CALLBACK_URL = " ";
  t.after(() => {
    if (previousUrl === undefined) delete process.env.VERCEL_BLOB_CALLBACK_URL;
    else process.env.VERCEL_BLOB_CALLBACK_URL = previousUrl;
  });
  assert.throws(
    () => getPizzaImageCallbackUrl({ isLocalStartup: true }),
    /require VERCEL_BLOB_CALLBACK_URL/,
  );
});

test("only admin and demoAdmin can request pizza image upload tokens", async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "test-only-pizza-upload-secret";
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });

  for (const role of ["admin", "demoAdmin"]) {
    const user = { _id: new mongoose.Types.ObjectId(), role };
    replace(t, User, "findById", async () => user);
    const error = await invokeMiddleware(authorizePizzaImageUpload, uploadRequest(createAccessToken(user)));
    assert.equal(error, undefined, `${role} should be allowed`);
  }

  for (const [role, token, expectedStatus] of [
    ["customer", true, 403],
    ["unauthenticated", false, 401],
  ]) {
    if (token) {
      const user = { _id: new mongoose.Types.ObjectId(), role };
      replace(t, User, "findById", async () => user);
      const error = await invokeMiddleware(authorizePizzaImageUpload, uploadRequest(createAccessToken(user)));
      assert.equal(error?.statusCode, expectedStatus);
    } else {
      const error = await invokeMiddleware(authorizePizzaImageUpload, uploadRequest(null));
      assert.equal(error?.statusCode, expectedStatus);
    }
  }
});

test("presigned URL issuance is narrowly scoped and uses the SDK OIDC credential resolver", async (t) => {
  const oldCallback = process.env.VERCEL_BLOB_CALLBACK_URL;
  const oldVercel = process.env.VERCEL;
  process.env.VERCEL_BLOB_CALLBACK_URL = "https://pizza-tunnel.example.test";
  process.env.VERCEL = "1";
  t.after(() => {
    if (oldCallback === undefined) delete process.env.VERCEL_BLOB_CALLBACK_URL;
    else process.env.VERCEL_BLOB_CALLBACK_URL = oldCallback;
    if (oldVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = oldVercel;
  });
  let issuedOptions;
  let receivedOptions;
  const issuedToken = { delegationToken: "test-delegation", clientSigningToken: "test-signing", validUntil: Date.now() + 60_000 };
  replace(t, blobSdk, "issueSignedToken", async (options) => { issuedOptions = options; return issuedToken; });
  replace(t, blobClient, "handleUploadPresigned", async (options) => {
    receivedOptions = options;
    const payload = options.body.payload;
    const result = await options.getSignedToken(payload.pathname, payload.clientPayload, payload.multipart);
    assert.equal(result.token, issuedToken);
    return { type: "blob.generate-presigned-url", presignedUrlPayload: { delegationToken: "test" } };
  });
  const { uploadPizzaImage } = require("../controllers/pizzaController");
  const { capture, res } = responseCapture();
  await uploadPizzaImage({ body: { type: "blob.generate-presigned-url", payload: { pathname: "pizza-images/123e4567-e89b-42d3-a456-426614174000.png", clientPayload: "untrusted", multipart: true } }, app: { locals: { isLocalStartup: true } }, url: "/images/upload" }, res);
  assert.equal(receivedOptions.body.type, "blob.generate-presigned-url");
  assert.equal(issuedOptions.pathname, "pizza-images/123e4567-e89b-42d3-a456-426614174000.png");
  assert.deepEqual(issuedOptions.operations, ["put"]);
  assert.deepEqual(issuedOptions.allowedContentTypes, ["image/png"]);
  assert.equal(issuedOptions.maximumSizeInBytes, 5 * 1024 * 1024);
  assert.equal(issuedOptions.clientPayload, undefined);
  assert.equal(issuedOptions.multipart, undefined);
  assert.equal(capture.statusCode, 200);
});

test("upload completion rejects invalid signatures and accepts verified callbacks without an admin session", async (t) => {
  const error = await invokeMiddleware(
    authorizePizzaImageUpload,
    uploadRequest(null, { type: "blob.upload-completed", payload: {} }),
  );
  assert.equal(error, undefined);

  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const oldKey = process.env.BLOB_WEBHOOK_PUBLIC_KEY;
  process.env.BLOB_WEBHOOK_PUBLIC_KEY = publicKey.export({ type: "spki", format: "pem" }).toString();
  t.after(() => {
    if (oldKey === undefined) delete process.env.BLOB_WEBHOOK_PUBLIC_KEY;
    else process.env.BLOB_WEBHOOK_PUBLIC_KEY = oldKey;
  });

  const { uploadPizzaImage } = require("../controllers/pizzaController");
  const body = { type: "blob.upload-completed", payload: { blob: { url: "https://store-id.public.blob.vercel-storage.com/pizza-images/123e4567-e89b-42d3-a456-426614174000.png", pathname: "pizza-images/123e4567-e89b-42d3-a456-426614174000.png", contentType: "image/png", contentDisposition: "inline" } } };
  let inspected = 0;
  replace(t, pizzaBlobService, "inspectPizzaBlob", async () => { inspected += 1; });

  const invalidResponse = responseCapture();
  await uploadPizzaImage({ body, headers: { "x-vercel-signature": "0".repeat(128) } }, invalidResponse.res);
  assert.equal(invalidResponse.capture.statusCode, 400);
  assert.equal(inspected, 0);

  const signature = crypto.sign(null, Buffer.from(JSON.stringify(body)), privateKey).toString("hex");
  const validResponse = responseCapture();
  await uploadPizzaImage({ body, headers: { "x-vercel-signature": signature } }, validResponse.res);
  assert.equal(validResponse.capture.statusCode, 200);
  assert.equal(inspected, 1);
});

test("verified completion safely cleans up content-signature-invalid uploads", async (t) => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const oldKey = process.env.BLOB_WEBHOOK_PUBLIC_KEY;
  process.env.BLOB_WEBHOOK_PUBLIC_KEY = publicKey.export({ type: "spki", format: "pem" }).toString();
  t.after(() => {
    if (oldKey === undefined) delete process.env.BLOB_WEBHOOK_PUBLIC_KEY;
    else process.env.BLOB_WEBHOOK_PUBLIC_KEY = oldKey;
  });
  const image = "https://store-id.public.blob.vercel-storage.com/pizza-images/123e4567-e89b-42d3-a456-426614174000.png";
  const body = { type: "blob.upload-completed", payload: { blob: { url: image, pathname: "pizza-images/123e4567-e89b-42d3-a456-426614174000.png", contentType: "image/png", contentDisposition: "inline" } } };
  let cleanupUrl;
  replace(t, pizzaBlobService, "inspectPizzaBlob", async () => { throw new pizzaBlobService.InvalidPizzaImageError("bad signature"); });
  replace(t, pizzaBlobService, "deletePizzaBlobIfUnreferenced", async (url) => { cleanupUrl = url; });
  const signature = crypto.sign(null, Buffer.from(JSON.stringify(body)), privateKey).toString("hex");
  const { capture, res } = responseCapture();
  await require("../controllers/pizzaController").uploadPizzaImage({ body, headers: { "x-vercel-signature": signature } }, res);
  assert.equal(capture.statusCode, 200);
  assert.equal(cleanupUrl, image);
});

test("a verified Blob URL is persisted on pizza creation", async (t) => {
  const image = "https://store-id.public.blob.vercel-storage.com/pizza-images/margherita-random.webp";
  const events = [];
  replace(t, pizzaBlobService, "inspectPizzaBlob", async (url) => { events.push(["validate", url]); });
  replace(t, Pizza, "create", async (values) => { events.push(["create", values.image]); return { ...values, _id: new mongoose.Types.ObjectId() }; });

  const { capture, res } = responseCapture();
  await createPizza({ body: { name: "Margherita", description: "A classic pizza pie", basePrice: 10, image, isAvailable: true } }, res, (error) => { throw error; });
  assert.equal(capture.statusCode, 201);
  assert.equal(capture.body.data.image, image);
  assert.deepEqual(events, [["validate", image], ["create", image]]);
});

test("pizza replacement saves the new URL before cleaning up the old Blob", async (t) => {
  const id = new mongoose.Types.ObjectId();
  const oldImage = "https://store-id.public.blob.vercel-storage.com/pizza-images/old-random.jpg";
  const newImage = "https://store-id.public.blob.vercel-storage.com/pizza-images/new-random.webp";
  const oldPizza = { _id: id, image: oldImage };
  const updatedPizza = { _id: id, image: newImage };
  const events = [];
  replace(t, Pizza, "findById", async () => oldPizza);
  replace(t, Pizza, "findByIdAndUpdate", async () => { events.push("database-update"); return updatedPizza; });
  replace(t, pizzaBlobService, "inspectPizzaBlob", async () => { events.push("validate-new-image"); });
  replace(t, pizzaBlobService, "deletePizzaBlobIfUnreferenced", async (url) => { events.push(["cleanup-old-image", url]); });

  const { capture, res } = responseCapture();
  await updatePizza({ params: { id: String(id) }, body: { image: newImage } }, res, (error) => { throw error; });
  assert.equal(capture.statusCode, 200);
  assert.deepEqual(events, ["validate-new-image", "database-update", ["cleanup-old-image", oldImage]]);
});

test("pizza deletion removes an image only after the database record is deleted", async (t) => {
  const id = new mongoose.Types.ObjectId();
  const image = "https://store-id.public.blob.vercel-storage.com/pizza-images/deleted-random.png";
  const events = [];
  replace(t, Pizza, "findByIdAndDelete", async () => { events.push("database-delete"); return { _id: id, image }; });
  replace(t, pizzaBlobService, "deletePizzaBlobIfUnreferenced", async (url) => { events.push(["blob-cleanup", url]); });

  const { capture, res } = responseCapture();
  await deletePizza({ params: { id: String(id) } }, res, (error) => { throw error; });
  assert.equal(capture.statusCode, 200);
  assert.deepEqual(events, ["database-delete", ["blob-cleanup", image]]);
});

test("Blob cleanup protects static, unrelated, and still-referenced images", async (t) => {
  let headCalls = 0;
  let deleteCalls = 0;
  replace(t, blobSdk, "head", async (url) => {
    headCalls += 1;
    const pathname = new URL(url).pathname.slice(1);
    return { pathname, contentType: "image/jpeg", size: 100 };
  });
  replace(t, blobSdk, "del", async () => { deleteCalls += 1; });
  assert.equal(await pizzaBlobService.deletePizzaBlobIfUnreferenced("/images/pizzas/margherita.webp", Pizza), false);
  assert.equal(await pizzaBlobService.deletePizzaBlobIfUnreferenced("https://images.example.test/pizza-images/a.jpg", Pizza), false);
  assert.equal(headCalls, 0);
  assert.equal(deleteCalls, 0);

  replace(t, Pizza, "exists", async () => true);
  const sharedImage = "https://store-id.public.blob.vercel-storage.com/pizza-images/shared-random.jpg";
  assert.equal(await pizzaBlobService.deletePizzaBlobIfUnreferenced(sharedImage, Pizza), false);
  assert.equal(headCalls, 0);

  replace(t, Pizza, "exists", async () => false);
  assert.equal(await pizzaBlobService.deletePizzaBlobIfUnreferenced(sharedImage, Pizza), true);
  assert.equal(headCalls, 1);
  assert.equal(deleteCalls, 1);
});

test("server-side Blob inspection rejects oversized and MIME-spoofed file data", async (t) => {
  const image = "https://store-id.public.blob.vercel-storage.com/pizza-images/test-random.png";
  let fetchImpl = async () => { throw new Error("fetch should not run for an oversized file"); };
  replace(t, blobSdk, "head", async () => ({ pathname: "pizza-images/test-random.png", contentType: "image/png", size: pizzaBlobService.MAX_PIZZA_IMAGE_BYTES + 1 }));
  replace(t, global, "fetch", (...args) => fetchImpl(...args));
  await assert.rejects(pizzaBlobService.inspectPizzaBlob(image), pizzaBlobService.InvalidPizzaImageError);

  replace(t, blobSdk, "head", async () => ({ pathname: "pizza-images/test-random.png", contentType: "image/png", size: 100 }));
  fetchImpl = async () => ({ ok: true, arrayBuffer: async () => Buffer.from("not actually a PNG") });
  await assert.rejects(pizzaBlobService.inspectPizzaBlob(image), pizzaBlobService.InvalidPizzaImageError);
});

test("image signature validation rejects content that only claims to be an image", () => {
  assert.equal(pizzaBlobService.matchesImageSignature(Buffer.from([0xff, 0xd8, 0xff, 0x00]), "image/jpeg"), true);
  assert.equal(pizzaBlobService.matchesImageSignature(Buffer.from("not an image"), "image/png"), false);
  assert.equal(pizzaBlobService.isPizzaBlobUrlCandidate("https://store-id.public.blob.vercel-storage.com/images/pizzas/static.webp"), false);
  assert.equal(pizzaBlobService.isPizzaBlobUrlCandidate("https://store-id.public.blob.vercel-storage.com/pizza-images/%2e%2e%2foutside.png"), false);
});
