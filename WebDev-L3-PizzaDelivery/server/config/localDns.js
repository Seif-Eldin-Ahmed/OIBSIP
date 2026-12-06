const dns = require("node:dns");
const { isIP } = require("node:net");

function configureLocalDns({
  env = process.env,
  isLocalStartup = false,
  resolver = dns,
} = {}) {
  if (
    !isLocalStartup ||
    env.NODE_ENV === "production" ||
    Object.hasOwn(env, "VERCEL")
  ) {
    return false;
  }

  const configuredServers = env.LOCAL_DNS_SERVERS;
  if (configuredServers === undefined) {
    return false;
  }

  if (typeof configuredServers !== "string" || !configuredServers.trim()) {
    throw new Error(
      "Invalid LOCAL_DNS_SERVERS: the setting is present but empty; provide a comma-separated list of IPv4 or IPv6 addresses.",
    );
  }

  const servers = configuredServers.split(",").map((server) => server.trim());
  const invalidServers = servers.filter((server) => !server || !isIP(server));

  if (invalidServers.length > 0) {
    throw new Error(
      "Invalid LOCAL_DNS_SERVERS: provide a comma-separated list of IPv4 or IPv6 addresses.",
    );
  }

  try {
    resolver.setServers(servers);
  } catch (error) {
    throw new Error(`Unable to apply LOCAL_DNS_SERVERS: ${error.message}`, {
      cause: error,
    });
  }

  return true;
}

module.exports = configureLocalDns;
