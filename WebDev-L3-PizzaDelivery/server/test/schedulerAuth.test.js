const test = require("node:test");
const assert = require("node:assert/strict");
const requireSchedulerAuth = require("../middleware/schedulerAuthMiddleware");

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    set(name, value) {
      this.headers[name] = value;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("scheduler auth rejects requests when SCHEDULER_SECRET is missing or blank", (t) => {
  const previousSecret = process.env.SCHEDULER_SECRET;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.SCHEDULER_SECRET;
    else process.env.SCHEDULER_SECRET = previousSecret;
  });

  for (const secret of [undefined, ""]) {
    if (secret === undefined) delete process.env.SCHEDULER_SECRET;
    else process.env.SCHEDULER_SECRET = secret;

    const res = makeResponse();
    let passed = false;
    requireSchedulerAuth({ get: () => "Bearer supplied" }, res, () => { passed = true; });

    assert.equal(passed, false);
    assert.equal(res.statusCode, 503);
  }
});

test("scheduler auth rejects missing, malformed, and invalid bearer tokens", (t) => {
  const previousSecret = process.env.SCHEDULER_SECRET;
  process.env.SCHEDULER_SECRET = "configured-test-secret";
  t.after(() => {
    if (previousSecret === undefined) delete process.env.SCHEDULER_SECRET;
    else process.env.SCHEDULER_SECRET = previousSecret;
  });

  for (const authorization of [
    undefined,
    "Basic token",
    "Bearer wrong-length",
    "Bearer xxxxxxxxxxxxxxxxxxxxxx",
  ]) {
    const res = makeResponse();
    let passed = false;
    requireSchedulerAuth({ get: () => authorization }, res, () => { passed = true; });
    assert.equal(passed, false);
    assert.equal(res.statusCode, 401);
    assert.equal(res.headers["WWW-Authenticate"], "Bearer");
  }
});

test("scheduler auth accepts the configured bearer token", (t) => {
  const previousSecret = process.env.SCHEDULER_SECRET;
  process.env.SCHEDULER_SECRET = "configured-test-secret";
  t.after(() => {
    if (previousSecret === undefined) delete process.env.SCHEDULER_SECRET;
    else process.env.SCHEDULER_SECRET = previousSecret;
  });

  const res = makeResponse();
  let passed = false;
  requireSchedulerAuth(
    { get: () => "Bearer configured-test-secret" },
    res,
    () => { passed = true; },
  );

  assert.equal(passed, true);
});
