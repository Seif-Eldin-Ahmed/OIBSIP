const User = require("./models/User");

async function testUserModel() {
  try {
    const user = new User({
      name: "Test Customer",
      email: "test@example.com",
      password: "password123",
    });

    // Trigger the pre-save middleware without saving to DB
    await user.validate();
    await user.constructor.hooks.execPre("save", user);

    const isHashed = user.password !== "password123";
    const correctPassword =
      await user.comparePassword("password123");
    const wrongPassword =
      await user.comparePassword("wrongpassword");

    console.log("Password is hashed:", isHashed);
    console.log("Correct password:", correctPassword);
    console.log("Wrong password:", wrongPassword);
  } catch (error) {
    console.log("Test failed:", error.message);
  }
}

testUserModel();
