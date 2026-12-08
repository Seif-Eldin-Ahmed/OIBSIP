const crypto = require("crypto");

const User = require("../models/User");
const RefreshToken = require("../models/RefreshToken");
const AppError = require("../utils/AppError");
const { sendEmail } = require("../utils/emailService");

const {
  createAccessToken,
  generateRefreshToken,
  hashToken,
  getRefreshTokenExpiration,
} = require("../utils/tokenService");

// Refresh token cookie configuration
function getCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth",
  };
}

function setRefreshTokenCookie(res, token, expiresAt) {
  res.cookie("refreshToken", token, {
    ...getCookieOptions(),
    expires: expiresAt,
  });
}

function clearRefreshTokenCookie(res) {
  res.clearCookie("refreshToken", getCookieOptions());
}

// Public user information
function getPublicUser(user) {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    isEmailVerified: user.isEmailVerified,
  };
}

// HTML escaping for email content
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };

    return entities[character];
  });
}

// Send email verification message
async function sendVerificationEmail(user, token) {
  const clientUrl =
    process.env.CLIENT_URL || "http://localhost:5173";
  const verificationUrl = `${clientUrl}/verify-email?token=${encodeURIComponent(token)}`;

  await sendEmail({
    to: user.email,
    subject: "Verify Your Pizza Delivery Account",
    text: `Hello ${user.name}, please verify your email using this link: ${verificationUrl}`,
    html: `
      <h2>Welcome to Pizza Delivery, ${escapeHtml(user.name)}!</h2>
      <p>Thank you for creating an account.</p>
      <p>Please click the link below to verify your email address:</p>
      <a href="${verificationUrl}">Verify My Email</a>
      <p>This link will expire in 24 hours.</p>
    `,
  });
}

// Create a refresh token session
async function createSession(user, req, res) {
  const refreshToken = generateRefreshToken();
  const tokenHash = hashToken(refreshToken);
  const expiresAt = getRefreshTokenExpiration();

  await RefreshToken.create({
    user: user._id,
    tokenHash,
    expiresAt,
    userAgent: req.get("user-agent") || null,
  });

  setRefreshTokenCookie(res, refreshToken, expiresAt);

  return createAccessToken(user);
}

// Register a new customer
async function register(req, res, next) {
  try {
    const { name, email, password } = req.body;

    if (
      typeof name !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string" ||
      !name.trim() ||
      !email.trim() ||
      !password
    ) {
      return next(
        new AppError(
          "Name, email, and password are required",
          400,
        ),
      );
    }

    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await User.findOne({
      email: normalizedEmail,
    });

    if (existingUser) {
      return next(
        new AppError(
          "This email is already registered",
          409,
        ),
      );
    }

    const verificationToken = crypto
      .randomBytes(32)
      .toString("hex");

    const hashedToken = hashToken(verificationToken);

    const user = new User({
      name: name.trim(),
      email: normalizedEmail,
      password,
      role: "customer",
      isEmailVerified: false,
      emailVerificationToken: hashedToken,
      emailVerificationExpires: new Date(
        Date.now() + 24 * 60 * 60 * 1000,
      ),
    });

    await user.save();

    await sendVerificationEmail(user, verificationToken);

    res.status(201).json({
      success: true,
      message:
        "Account created successfully. Please check your email to verify your account.",
    });
  } catch (error) {
    next(error);
  }
}

// Verify customer email
async function verifyEmail(req, res, next) {
  try {
    const { token } = req.query;

    if (!token || typeof token !== "string") {
      return next(
        new AppError("Verification token is required", 400),
      );
    }

    const hashedToken = hashToken(token);

    const user = await User.findOne({
      emailVerificationToken: hashedToken,
      emailVerificationExpires: { $gt: new Date() },
    }).select(
      "+emailVerificationToken +emailVerificationExpires",
    );

    if (!user) {
      return next(
        new AppError(
          "Invalid or expired verification token",
          400,
        ),
      );
    }

    user.isEmailVerified = true;
    user.emailVerificationToken = null;
    user.emailVerificationExpires = null;

    await user.save();

    res.status(200).json({
      success: true,
      message:
        "Email verified successfully. You can now log in.",
    });
  } catch (error) {
    next(error);
  }
}

// Resend email verification
async function resendVerificationEmail(req, res, next) {
  try {
    const { email } = req.body;

    if (typeof email !== "string" || !email.trim()) {
      return next(new AppError("Email is required", 400));
    }

    const normalizedEmail = email.trim().toLowerCase();

    const user = await User.findOne({
      email: normalizedEmail,
    });

    if (!user) {
      return next(new AppError("User not found", 404));
    }

    if (user.isEmailVerified) {
      return next(
        new AppError("Email is already verified", 400),
      );
    }

    const verificationToken = crypto
      .randomBytes(32)
      .toString("hex");

    user.emailVerificationToken = hashToken(
      verificationToken,
    );
    user.emailVerificationExpires = new Date(
      Date.now() + 24 * 60 * 60 * 1000,
    );

    await user.save();

    await sendVerificationEmail(user, verificationToken);

    res.status(200).json({
      success: true,
      message: "A new verification email has been sent.",
    });
  } catch (error) {
    next(error);
  }
}

// Shared login logic
async function authenticateUser(
  req,
  res,
  next,
  requiredRole,
) {
  try {
    const { email, password } = req.body;

    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      !email.trim() ||
      !password
    ) {
      return next(
        new AppError(
          "Email and password are required",
          400,
        ),
      );
    }

    const normalizedEmail = email.trim().toLowerCase();

    const user = await User.findOne({
      email: normalizedEmail,
    }).select("+password");

    if (!user || !(await user.comparePassword(password))) {
      return next(
        new AppError("Incorrect email or password", 401),
      );
    }

    const acceptedRoles = Array.isArray(requiredRole)
      ? requiredRole
      : [requiredRole];

    if (!acceptedRoles.includes(user.role)) {
      return next(
        new AppError("Incorrect email or password", 401),
      );
    }

    if (!user.isEmailVerified) {
      return next(
        new AppError(
          "Please verify your email before logging in",
          403,
        ),
      );
    }

    const accessToken = await createSession(user, req, res);

    res.status(200).json({
      success: true,
      message: "Login successful",
      accessToken,
      user: getPublicUser(user),
    });
  } catch (error) {
    next(error);
  }
}

// Customer login
async function login(req, res, next) {
  return authenticateUser(req, res, next, "customer");
}

// Admin login
async function adminLogin(req, res, next) {
  return authenticateUser(req, res, next, ["admin", "demoAdmin"]);
}

// Refresh access token and rotate refresh token
async function refreshAccessToken(req, res, next) {
  try {
    const currentToken = req.cookies?.refreshToken;

    if (!currentToken) {
      return next(
        new AppError("Refresh token is missing", 401),
      );
    }

    const currentTokenHash = hashToken(currentToken);

    const storedToken = await RefreshToken.findOne({
      tokenHash: currentTokenHash,
    }).select("+tokenHash");

    if (!storedToken) {
      clearRefreshTokenCookie(res);
      return next(
        new AppError("Invalid refresh token", 401),
      );
    }

    // Detect reuse of a revoked refresh token
    if (storedToken.revokedAt) {
      await RefreshToken.updateMany(
        {
          user: storedToken.user,
          revokedAt: null,
        },
        {
          $set: { revokedAt: new Date() },
        },
      );

      clearRefreshTokenCookie(res);

      return next(
        new AppError(
          "Refresh token reuse detected. Please log in again.",
          401,
        ),
      );
    }

    if (storedToken.expiresAt <= new Date()) {
      clearRefreshTokenCookie(res);
      return next(
        new AppError("Refresh token has expired", 401),
      );
    }

    const user = await User.findById(storedToken.user);

    if (!user) {
      clearRefreshTokenCookie(res);
      return next(
        new AppError("User no longer exists", 401),
      );
    }

    const newRefreshToken = generateRefreshToken();
    const newTokenHash = hashToken(newRefreshToken);
    const newExpiresAt = getRefreshTokenExpiration();

    const newTokenDocument = await RefreshToken.create({
      user: user._id,
      tokenHash: newTokenHash,
      expiresAt: newExpiresAt,
      userAgent: req.get("user-agent") || null,
    });

    // Atomically revoke the old token
    const revokedToken =
      await RefreshToken.findOneAndUpdate(
        {
          _id: storedToken._id,
          revokedAt: null,
          expiresAt: { $gt: new Date() },
        },
        {
          $set: {
            revokedAt: new Date(),
            replacedByTokenHash: newTokenHash,
          },
        },
        { new: true },
      );

    if (!revokedToken) {
      await RefreshToken.deleteOne({
        _id: newTokenDocument._id,
      });

      clearRefreshTokenCookie(res);

      return next(
        new AppError(
          "Refresh token is no longer valid",
          401,
        ),
      );
    }

    setRefreshTokenCookie(
      res,
      newRefreshToken,
      newExpiresAt,
    );

    res.status(200).json({
      success: true,
      message: "Access token refreshed successfully",
      accessToken: createAccessToken(user),
      user: getPublicUser(user),
    });
  } catch (error) {
    next(error);
  }
}

// Logout and revoke current refresh token
async function logout(req, res, next) {
  try {
    const refreshToken = req.cookies?.refreshToken;

    if (refreshToken) {
      const tokenHash = hashToken(refreshToken);

      await RefreshToken.findOneAndUpdate(
        {
          tokenHash,
          revokedAt: null,
        },
        {
          $set: { revokedAt: new Date() },
        },
      );
    }

    clearRefreshTokenCookie(res);

    res.status(200).json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (error) {
    next(error);
  }
}

// Get current logged-in user
async function getMe(req, res, next) {
  try {
    res.status(200).json({
      success: true,
      user: getPublicUser(req.user),
    });
  } catch (error) {
    next(error);
  }
}

// Request password reset
async function forgotPassword(req, res, next) {
  try {
    const { email } = req.body;

    if (typeof email !== "string" || !email.trim()) {
      return next(new AppError("Email is required", 400));
    }

    const normalizedEmail = email.trim().toLowerCase();

    const user = await User.findOne({
      email: normalizedEmail,
    });

    // Use the same response whether the account exists or not
    const response = {
      success: true,
      message:
        "If an account exists with this email, a password reset link will be sent.",
    };

    if (!user) {
      return res.status(200).json(response);
    }

    const resetToken = crypto
      .randomBytes(32)
      .toString("hex");

    user.passwordResetToken = hashToken(resetToken);
    user.passwordResetExpires = new Date(
      Date.now() + 60 * 60 * 1000,
    );

    await user.save();

    const clientUrl =
      process.env.CLIENT_URL || "http://localhost:5173";
    const resetUrl = `${clientUrl}/reset-password?token=${encodeURIComponent(resetToken)}`;

    await sendEmail({
      to: user.email,
      subject: "Pizza Delivery - Password Reset",
      text: `Use this link to reset your password: ${resetUrl}. This link expires in one hour.`,
      html: `
        <h2>Password Reset</h2>
        <p>We received a request to reset your password.</p>
        <a href="${resetUrl}">Reset My Password</a>
        <p>This link will expire in one hour.</p>
        <p>If you did not request this, you can ignore this email.</p>
      `,
    });

    res.status(200).json(response);
  } catch (error) {
    next(error);
  }
}

// Reset password using email token
async function resetPassword(req, res, next) {
  try {
    const { token, password } = req.body;

    if (
      typeof token !== "string" ||
      !token ||
      typeof password !== "string" ||
      !password
    ) {
      return next(
        new AppError(
          "Reset token and new password are required",
          400,
        ),
      );
    }

    if (password.length < 8) {
      return next(
        new AppError(
          "Password must be at least 8 characters",
          400,
        ),
      );
    }

    const user = await User.findOne({
      passwordResetToken: hashToken(token),
      passwordResetExpires: { $gt: new Date() },
    }).select("+passwordResetToken +passwordResetExpires");

    if (!user) {
      return next(
        new AppError(
          "Invalid or expired password reset token",
          400,
        ),
      );
    }

    user.password = password;
    user.passwordResetToken = null;
    user.passwordResetExpires = null;

    await user.save();

    // Revoke all existing refresh sessions after password reset
    await RefreshToken.updateMany(
      {
        user: user._id,
        revokedAt: null,
      },
      {
        $set: { revokedAt: new Date() },
      },
    );

    clearRefreshTokenCookie(res);

    res.status(200).json({
      success: true,
      message:
        "Password reset successfully. Please log in again.",
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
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
};
