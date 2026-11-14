require("dotenv").config();

const mongoose = require("mongoose");
const connectDB = require("../config/db");
const User = require("../models/User");

async function createAdmin() {
  try {
    const { ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD } =
      process.env;

    if (!ADMIN_NAME || !ADMIN_EMAIL || !ADMIN_PASSWORD) {
      throw new Error(
        "Admin environment variables are missing",
      );
    }

    await connectDB();

    const normalizedEmail =
      ADMIN_EMAIL.trim().toLowerCase();

    const existingUser = await User.findOne({
      email: normalizedEmail,
    });

    if (existingUser) {
      if (existingUser.role === "admin") {
        console.log(
          "Admin account already exists. No changes made.",
        );
        return;
      }

      throw new Error(
        "This email already belongs to a customer account. Use a different admin email.",
      );
    }

    const admin = await User.create({
      name: ADMIN_NAME,
      email: normalizedEmail,
      password: ADMIN_PASSWORD,
      role: "admin",
      isEmailVerified: true,
    });

    console.log("Admin account created successfully!");
    console.log(`Admin email: ${admin.email}`);
  } catch (error) {
    console.error("Admin creation failed:", error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    console.log("Database connection closed.");
  }
}

createAdmin();
