const test = require("node:test");
const assert = require("node:assert/strict");
const { expireCheckoutSession, retrieveCheckoutSession } = require("../services/xpayService");

const SESSION = { id: "cs_test_123", status: "expired", paymentStatus: "unpaid" };

function response(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => typeof body === "string" ? body : JSON.stringify(body) };
}

test("expiration returns the XPay session and uses the documented endpoint", async (t) => {
  const originalFetch = global.fetch;
  const oldSecret = process.env.XPAY_SECRET_KEY;
  t.after(() => { global.fetch = originalFetch; if (oldSecret === undefined) delete process.env.XPAY_SECRET_KEY; else process.env.XPAY_SECRET_KEY = oldSecret; });
  process.env.XPAY_SECRET_KEY = "sk_test_unit_test_secret";
  let request;
  global.fetch = async (url, options) => { request = { url, options }; return response(200, SESSION); };
  assert.deepEqual(await expireCheckoutSession("cs_test_123"), SESSION);
  assert.equal(request.url, "https://api.xpay.app/checkout/sessions/cs_test_123/expire");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.Authorization, "Bearer sk_test_unit_test_secret");
});

test("retrieval uses GET and validates returned session identity", async (t) => {
  const originalFetch = global.fetch;
  const oldSecret = process.env.XPAY_SECRET_KEY;
  t.after(() => { global.fetch = originalFetch; if (oldSecret === undefined) delete process.env.XPAY_SECRET_KEY; else process.env.XPAY_SECRET_KEY = oldSecret; });
  process.env.XPAY_SECRET_KEY = "sk_test_unit_test_secret";
  let request;
  global.fetch = async (url, options) => { request = { url, options }; return response(200, { ...SESSION, status: "complete" }); };
  assert.deepEqual(await retrieveCheckoutSession("cs_test_123"), { ...SESSION, status: "complete" });
  assert.equal(request.url, "https://api.xpay.app/checkout/sessions/cs_test_123");
  assert.equal(request.options.method, "GET");
  global.fetch = async () => response(200, { ...SESSION, id: "other" });
  await assert.rejects(retrieveCheckoutSession("cs_test_123"), /did not match/);
});

test("HTTP errors retain status and safe provider details without credentials", async (t) => {
  const originalFetch = global.fetch;
  const oldSecret = process.env.XPAY_SECRET_KEY;
  t.after(() => { global.fetch = originalFetch; if (oldSecret === undefined) delete process.env.XPAY_SECRET_KEY; else process.env.XPAY_SECRET_KEY = oldSecret; });
  process.env.XPAY_SECRET_KEY = "sk_test_unit_test_secret";
  global.fetch = async () => response(409, { error: { code: "payment_still_confirming", message: "Still confirming" } });
  await assert.rejects(expireCheckoutSession("cs_test_123"), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.code, "payment_still_confirming");
    assert.match(error.message, /Still confirming/);
    assert.doesNotMatch(error.message, /unit_test_secret/);
    return true;
  });
});

test("invalid ids and malformed success responses are rejected", async (t) => {
  await assert.rejects(retrieveCheckoutSession(" "), /ID is required/);
  const originalFetch = global.fetch;
  const oldSecret = process.env.XPAY_SECRET_KEY;
  t.after(() => { global.fetch = originalFetch; if (oldSecret === undefined) delete process.env.XPAY_SECRET_KEY; else process.env.XPAY_SECRET_KEY = oldSecret; });
  process.env.XPAY_SECRET_KEY = "sk_test_unit_test_secret";
  global.fetch = async () => response(200, "not-json");
  await assert.rejects(retrieveCheckoutSession("cs_test_123"), /invalid response body/);
});
