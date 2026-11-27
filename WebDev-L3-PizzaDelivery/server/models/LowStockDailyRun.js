const mongoose = require("mongoose");

const lowStockDailyRunSchema = new mongoose.Schema(
  {
    runDate: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },

    status: {
      type: String,
      enum: ["running", "succeeded", "failed"],
      required: true,
    },

    ownerToken: {
      type: String,
      required: true,
    },
  },
  { timestamps: true },
);

lowStockDailyRunSchema.index({ runDate: 1 }, { unique: true });

module.exports = mongoose.model("LowStockDailyRun", lowStockDailyRunSchema);
