const express = require("express");

const {
  register,
  verifyEmail,
  resendVerificationEmail,
  login,
  adminLogin,
  refreshAccessToken,
  logout,
  getMe,
  forgotPassword,
  resetPassword,
} = require("../controllers/authController");

const {
  protect,
  restrictTo,
} = require("../middleware/authMiddleware");

const {
  loginLimiter,
  registerLimiter,
  passwordResetLimiter,
  verificationLimiter,
} = require("../middleware/rateLimitMiddleware");

const router = express.Router();

// Customer registration and email verification
router.post("/register", registerLimiter, register);
router.get(
  "/verify-email",
  verificationLimiter,
  verifyEmail,
);
router.post(
  "/resend-verification",
  verificationLimiter,
  resendVerificationEmail,
);

// Customer and admin login
router.post("/login", loginLimiter, login);
router.post("/admin/login", loginLimiter, adminLogin);

// Refresh access token
router.post("/refresh", refreshAccessToken);

// Logout
router.post("/logout", logout);

// Current authenticated user
router.get("/me", protect, getMe);

// Password reset
router.post(
  "/forgot-password",
  passwordResetLimiter,
  forgotPassword,
);
router.post(
  "/reset-password",
  passwordResetLimiter,
  resetPassword,
);

// Admin-only account information
router.get(
  "/admin/me",
  protect,
  restrictTo("admin"),
  getMe,
);

module.exports = router;
