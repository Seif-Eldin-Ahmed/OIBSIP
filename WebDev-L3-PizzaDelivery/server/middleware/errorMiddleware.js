function errorMiddleware(err, req, res, next) {
  let statusCode = err.statusCode || 500;
  let message =
    statusCode >= 500
      ? "Internal Server Error"
      : err.message || "Request failed";

  // Log unexpected server errors for debugging
  if (statusCode >= 500) {
    console.error("Server Error:", err);
  }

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

  res.status(statusCode).json({
    success: false,
    status: err.status || "error",
    message,
  });
}

module.exports = errorMiddleware;
