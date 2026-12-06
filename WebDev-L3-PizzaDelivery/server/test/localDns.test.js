const test = require("node:test");
const assert = require("node:assert/strict");
const configureLocalDns = require("../config/localDns");

function fakeResolver() {
  return {
    calls: [],
    setServers(servers) {
      this.calls.push(servers);
    },
  };
}

test("applies configured DNS servers for local startup", () => {
  const resolver = fakeResolver();
  const applied = configureLocalDns({
    env: { LOCAL_DNS_SERVERS: " 8.8.8.8, 2001:4860:4860::8888 " },
    isLocalStartup: true,
    resolver,
  });

  assert.equal(applied, true);
  assert.deepEqual(resolver.calls, [["8.8.8.8", "2001:4860:4860::8888"]]);
});

test("preserves default DNS when setting is absent or startup is not local", () => {
  const resolver = fakeResolver();

  assert.equal(configureLocalDns({ env: {}, isLocalStartup: true, resolver }), false);
  assert.equal(
    configureLocalDns({
      env: { LOCAL_DNS_SERVERS: "8.8.8.8" },
      isLocalStartup: false,
      resolver,
    }),
    false,
  );
  assert.deepEqual(resolver.calls, []);
});

test("rejects malformed DNS server addresses clearly", () => {
  const resolver = fakeResolver();

  assert.throws(
    () => configureLocalDns({
      env: { LOCAL_DNS_SERVERS: "8.8.8.8,not-an-ip" },
      isLocalStartup: true,
      resolver,
    }),
    /Invalid LOCAL_DNS_SERVERS: provide a comma-separated list of IPv4 or IPv6 addresses\./,
  );
  assert.deepEqual(resolver.calls, []);
});

test("rejects empty and whitespace-only DNS server settings clearly", () => {
  const resolver = fakeResolver();
  const emptySettingError =
    /Invalid LOCAL_DNS_SERVERS: the setting is present but empty; provide a comma-separated list of IPv4 or IPv6 addresses\./;

  for (const value of ["", "   ", "\t\n"]) {
    assert.throws(
      () => configureLocalDns({
        env: { LOCAL_DNS_SERVERS: value },
        isLocalStartup: true,
        resolver,
      }),
      emptySettingError,
    );
  }

  assert.deepEqual(resolver.calls, []);
});

test("never applies the override in production or when VERCEL is set", () => {
  const resolver = fakeResolver();
  const configured = { LOCAL_DNS_SERVERS: "8.8.8.8" };

  assert.equal(
    configureLocalDns({
      env: { ...configured, NODE_ENV: "production" },
      isLocalStartup: true,
      resolver,
    }),
    false,
  );
  assert.equal(
    configureLocalDns({
      env: { ...configured, VERCEL: "1" },
      isLocalStartup: true,
      resolver,
    }),
    false,
  );
  assert.deepEqual(resolver.calls, []);
});

test("skips empty DNS settings in production and when VERCEL is set", () => {
  const resolver = fakeResolver();
  const configured = { LOCAL_DNS_SERVERS: "" };

  assert.equal(
    configureLocalDns({
      env: { ...configured, NODE_ENV: "production" },
      isLocalStartup: true,
      resolver,
    }),
    false,
  );
  assert.equal(
    configureLocalDns({
      env: { ...configured, VERCEL: "1" },
      isLocalStartup: true,
      resolver,
    }),
    false,
  );
  assert.deepEqual(resolver.calls, []);
});
