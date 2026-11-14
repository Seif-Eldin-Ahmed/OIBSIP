const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST,
  port: Number(process.env.EMAIL_PORT),
  secure: false,
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

async function sendEmail({ to, subject, text, html }) {
  const emailOptions = {
    from: process.env.EMAIL_FROM,
    to,
    subject,
    text,
    html,
  };

  const info = await transporter.sendMail(emailOptions);

  console.log("Email sent successfully:", info.messageId);

  return info;
}

async function verifyEmailConnection() {
  await transporter.verify();

  console.log("Email server connection is ready!");
}

module.exports = {
  sendEmail,
  verifyEmailConnection,
};
