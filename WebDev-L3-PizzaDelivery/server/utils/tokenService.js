const jwt = require("jsonwebtoken");
const crypto = require("crypto");

// Generate a short-lived Access Token
function createAccessToken(user) {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured");
  }

  return jwt.sign(
    {
      sub: user._id.toString(),
      role: user.role,
    },
    process.env.JWT_SECRET,
    {
      expiresIn: process.env.JWT_EXPIRES_IN || "15m",
    },
  );
}

// Verify an Access Token
function verifyAccessToken(token) {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured");
  }

  return jwt.verify(token, process.env.JWT_SECRET);
}

// Generate a cryptographically secure Refresh Token
function generateRefreshToken() {
  return crypto.randomBytes(64).toString("hex");
}

// Hash a token using SHA-256
function hashToken(token) {
  return crypto
    .createHash("sha256")
    .update(token)
    .digest("hex");
}

// Calculate Refresh Token expiration date
function getRefreshTokenExpiration() {
  const expirationDays = Number(
    process.env.REFRESH_TOKEN_EXPIRES_DAYS || 7,
  );

  if (
    !Number.isInteger(expirationDays) ||
    expirationDays <= 0
  ) {
    throw new Error(
      "Invalid refresh token expiration setting",
    );
  }

  return new Date(
    Date.now() + expirationDays * 24 * 60 * 60 * 1000,
  );
}

module.exports = {
  createAccessToken,
  verifyAccessToken,
  generateRefreshToken,
  hashToken,
  getRefreshTokenExpiration,
};
