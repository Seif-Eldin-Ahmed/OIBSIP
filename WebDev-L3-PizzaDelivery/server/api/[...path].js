const app = require("../app");
const connectDB = require("../config/db");

function ensureApiPrefix(req) {
  const requestUrl = req.url || "/";
  const queryIndex = requestUrl.indexOf("?");
  const pathname = queryIndex === -1
    ? requestUrl
    : requestUrl.slice(0, queryIndex);
  const query = queryIndex === -1
    ? ""
    : requestUrl.slice(queryIndex);

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return;
  }

  req.url = `/api${pathname.startsWith("/") ? pathname : `/${pathname}`}${query}`;
}

function forwardToExpress(req, res) {
  return new Promise((resolve, reject) => {
    const finish = () => {
      res.removeListener("finish", finish);
      res.removeListener("close", finish);
      resolve();
    };

    res.once("finish", finish);
    res.once("close", finish);

    try {
      app(req, res);
    } catch (error) {
      res.removeListener("finish", finish);
      res.removeListener("close", finish);
      reject(error);
    }
  });
}

module.exports = async function handler(req, res) {
  ensureApiPrefix(req);

  const pathname = (req.url || "/").split("?")[0];

  // CORS preflight and the database-independent health route need no connection.
  if (
    req.method === "OPTIONS" ||
    (req.method === "GET" && ["/api/health", "/api/health/"].includes(pathname))
  ) {
    return forwardToExpress(req, res);
  }

  try {
    await connectDB();
  } catch (error) {
    console.error("Vercel function could not connect to MongoDB:", error.message);
    return res.status(503).json({
      success: false,
      status: "error",
      message: "Service temporarily unavailable",
    });
  }

  return forwardToExpress(req, res);
};
