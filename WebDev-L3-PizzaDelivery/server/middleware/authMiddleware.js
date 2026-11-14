const User = require("../models/User");
const AppError = require("../utils/AppError");
const {
  verifyAccessToken,
} = require("../utils/tokenService");

// Protect routes using JWT
async function protect(req, res, next) {
  try {
    let token;

    const authorization = req.headers.authorization;

    if (
      authorization &&
      authorization.startsWith("Bearer ")
    ) {
      token = authorization.split(" ")[1];
    }

    if (!token) {
      return next(
        new AppError(
          "You are not logged in. Please log in first.",
          401,
        ),
      );
    }

    let decoded;

    try {
      decoded = verifyAccessToken(token);
    } catch (error) {
      return next(
        new AppError(
          "Invalid or expired access token",
          401,
        ),
      );
    }

    const user = await User.findById(decoded.sub);

    if (!user) {
      return next(
        new AppError(
          "The user belonging to this token no longer exists",
          401,
        ),
      );
    }

    req.user = user;

    next();
  } catch (error) {
    next(error);
  }
}

// Require verified email
function requireVerifiedEmail(req, res, next) {
  if (!req.user) {
    return next(
      new AppError("Authentication is required", 401),
    );
  }

  if (!req.user.isEmailVerified) {
    return next(
      new AppError(
        "Please verify your email before placing an order",
        403,
      ),
    );
  }

  next();
}

// Restrict routes to specific roles
function restrictTo(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(
        new AppError("Authentication is required", 401),
      );
    }

    if (!roles.includes(req.user.role)) {
      return next(
        new AppError(
          "You do not have permission to perform this action",
          403,
        ),
      );
    }

    next();
  };
}

module.exports = {
  protect,
  requireVerifiedEmail,
  restrictTo,
};
