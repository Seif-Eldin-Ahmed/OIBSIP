const crypto = require("node:crypto");

function requireSchedulerAuth(req, res, next) {
  const configuredSecret = process.env.SCHEDULER_SECRET;
  if (!configuredSecret || !configuredSecret.trim()) {
    return res.status(503).json({
      success: false,
      message: "Scheduler authentication is not configured",
    });
  }

  const authorization = req.get("authorization") || "";
  const match = /^Bearer ([^\s]+)$/i.exec(authorization);
  if (!match) {
    res.set("WWW-Authenticate", "Bearer");
    return res.status(401).json({
      success: false,
      message: "Scheduler authentication required",
    });
  }

  const expected = Buffer.from(configuredSecret, "utf8");
  const received = Buffer.from(match[1], "utf8");
  if (
    expected.length !== received.length ||
    !crypto.timingSafeEqual(expected, received)
  ) {
    res.set("WWW-Authenticate", "Bearer");
    return res.status(401).json({
      success: false,
      message: "Invalid scheduler credentials",
    });
  }

  return next();
}

module.exports = requireSchedulerAuth;
