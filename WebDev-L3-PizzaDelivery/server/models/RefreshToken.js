const mongoose = require("mongoose");

const refreshTokenSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    tokenHash: {
      type: String,
      required: true,
      unique: true,
      select: false,
    },

    expiresAt: {
      type: Date,
      required: true,
    },

    revokedAt: {
      type: Date,
      default: null,
    },

    replacedByTokenHash: {
      type: String,
      default: null,
      select: false,
    },

    userAgent: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

// Automatically remove expired sessions from MongoDB
refreshTokenSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0 },
);

// Help find active sessions for a user
refreshTokenSchema.index({
  user: 1,
  revokedAt: 1,
});

const RefreshToken = mongoose.model(
  "RefreshToken",
  refreshTokenSchema,
);

module.exports = RefreshToken;
