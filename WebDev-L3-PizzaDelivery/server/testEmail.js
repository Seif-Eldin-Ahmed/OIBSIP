require("dotenv").config();

const { sendEmail } = require("./utils/emailService");

async function testEmail() {
  try {
    await sendEmail({
      to: process.env.EMAIL_USER,
      subject: "Pizza Delivery - Email Test",
      text: "Your email service is working successfully!",
      html: `
        <h2>Pizza Delivery</h2>
        <p>Your email service is working successfully!</p>
      `,
    });

    console.log("Email sending test passed!");
  } catch (error) {
    console.error("Email sending test failed:");
    console.error(error.message);
  }
}

testEmail();
