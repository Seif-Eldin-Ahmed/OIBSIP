const test = require("node:test");
const assert = require("node:assert/strict");

test("Vercel entrypoint exports the Express app and connects before API routes", async (t) => {
  const dbPath = require.resolve("../config/db");
  const appPath = require.resolve("../app");
  const indexPath = require.resolve("../index");
  const originalDb = require(dbPath);
  let connectionCount = 0;
  require.cache[dbPath].exports = async () => { connectionCount++; };
  delete require.cache[appPath];
  delete require.cache[indexPath];

  const app = require(indexPath);
  assert.equal(typeof app, "function");
  assert.equal(typeof app.listen, "function");
  assert.equal(typeof app.startServer, "function");

  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    require.cache[dbPath].exports = originalDb;
    delete require.cache[appPath];
    delete require.cache[indexPath];
  });
  await new Promise((resolve) => server.once("listening", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const health = await fetch(`${baseUrl}/api/health`);
  assert.equal(health.status, 200);
  assert.equal(connectionCount, 0);

  const apiResponse = await fetch(`${baseUrl}/api/toppings`);
  assert.equal(connectionCount, 1);
  assert.notEqual(apiResponse.status, 503);
});
