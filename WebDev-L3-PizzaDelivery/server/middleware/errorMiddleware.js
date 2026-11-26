function errorMiddleware(err, req, res, next) {
  let statusCode = err.statusCode || 500;
  let message = err.message || "Request failed";

  if (
    err instanceof SyntaxError &&
    err.status === 400 &&
    "body" in err
  ) {
    statusCode = 400;
    message = "Invalid JSON request body";
  }

  if (err.name === "ValidationError") {
    statusCode = 400;
    const fields = Object.keys(err.errors || {}).filter((field) =>
      /^[a-zA-Z0-9_.]+$/.test(field),
    );
    message = fields.length
      ? `Validation failed for: ${fields.join(", ")}`
      : "Validation failed";
  }

  if (err.name === "CastError") {
    statusCode = 400;
    message = "Invalid ID format";
  }

  // Handle duplicate values, such as an existing email
  if (err.code === 11000) {
    statusCode = 409;
    message = "A record with this value already exists";
  }

  // Preserve the established safe operational 503 response, but mask other 5xx details.
  const safeOperationalUnavailable =
    statusCode === 503 && err.isOperational;
  if (statusCode >= 500 && !safeOperationalUnavailable) {
    message = "Internal Server Error";
    if (!err.isOperational) console.error("Server Error:", err);
  }

  res.status(statusCode).json({
    success: false,
    status: err.status || "error",
    message,
  });
}

module.exports = errorMiddleware;
