const crypto = require("node:crypto");

const MAX_TIMESTAMP_AGE_SECONDS = 5 * 60;

function verifyXPayWebhookSignature(
  rawBody,
  signatureHeader,
) {
  const webhookSecret = process.env.XPAY_WEBHOOK_SECRET;

  if (
    !webhookSecret ||
    !webhookSecret.startsWith("whsec_")
  ) {
    throw new Error(
      "Valid XPAY_WEBHOOK_SECRET is not configured",
    );
  }

  if (!Buffer.isBuffer(rawBody)) {
    return false;
  }

  if (typeof signatureHeader !== "string") {
    return false;
  }

  const parts = signatureHeader.split(",");

  let timestamp;
  const signatures = [];

  for (const part of parts) {
    const separatorIndex = part.indexOf("=");

    if (separatorIndex === -1) continue;

    const key = part.slice(0, separatorIndex).trim();
    const value = part.slice(separatorIndex + 1).trim();

    if (key === "t") {
      timestamp = value;
    }

    if (key === "v1") {
      signatures.push(value);
    }
  }

  if (
    !timestamp ||
    !/^\d+$/.test(timestamp) ||
    signatures.length === 0
  ) {
    return false;
  }

  const timestampNumber = Number(timestamp);
  const currentTimestamp = Math.floor(Date.now() / 1000);

  if (
    !Number.isSafeInteger(timestampNumber) ||
    Math.abs(currentTimestamp - timestampNumber) >
      MAX_TIMESTAMP_AGE_SECONDS
  ) {
    return false;
  }

  const signedPayload = Buffer.concat([
    Buffer.from(`${timestamp}.`, "utf8"),
    rawBody,
  ]);

  const expectedSignature = crypto
    .createHmac("sha256", webhookSecret)
    .update(signedPayload)
    .digest();

  return signatures.some((signature) => {
    if (!/^[a-fA-F0-9]{64}$/.test(signature)) {
      return false;
    }

    const receivedSignature = Buffer.from(signature, "hex");

    return (
      receivedSignature.length ===
        expectedSignature.length &&
      crypto.timingSafeEqual(
        expectedSignature,
        receivedSignature,
      )
    );
  });
}

module.exports = {
  verifyXPayWebhookSignature,
};
