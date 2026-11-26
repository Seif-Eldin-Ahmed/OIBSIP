const XPAY_API_URL = "https://api.xpay.app";

class XPayApiError extends Error {
  constructor(message, { status, code, type } = {}) {
    super(message);
    this.name = "XPayApiError";
    this.status = status;
    this.code = code;
    this.type = type;
  }
}

function validateSessionId(sessionId) {
  if (typeof sessionId !== "string" || !sessionId.trim()) {
    throw new Error("XPay checkout session ID is required");
  }
  return sessionId.trim();
}

function sanitizeErrorText(value) {
  return String(value || "")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/sk_(?:test|live)_\S+/gi, "[redacted]")
    .slice(0, 500);
}

async function readXPayResponse(response, operation) {
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    if (response.ok) {
      throw new Error(`XPay ${operation} returned an invalid response body`);
    }
    data = null;
  }

  if (!response.ok) {
    const detail = data?.error?.message || data?.message || data?.error || text;
    const safeDetail = sanitizeErrorText(
      typeof detail === "string" ? detail : JSON.stringify(detail),
    );
    throw new XPayApiError(
      `XPay ${operation} failed (${response.status})${safeDetail ? `: ${safeDetail}` : ""}`,
      {
        status: response.status,
        code: data?.error?.code || data?.code,
        type: data?.error?.type || data?.type,
      },
    );
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`XPay ${operation} returned an invalid response body`);
  }
  return data;
}

function validateCheckoutSession(session, requestedId) {
  if (!session || typeof session !== "object" || typeof session.id !== "string") {
    throw new Error("XPay returned an invalid checkout session");
  }
  if (session.id !== requestedId) {
    throw new Error("XPay response did not match the requested session");
  }
  if (!["open", "complete", "expired"].includes(session.status)) {
    throw new Error("XPay returned an unknown checkout session status");
  }
  if (!["paid", "unpaid", "no_payment_required"].includes(session.paymentStatus)) {
    throw new Error("XPay returned an unknown checkout payment status");
  }
  return session;
}

function getXPaySecretKey() {
  const secretKey = process.env.XPAY_SECRET_KEY;

  if (!secretKey) {
    throw new Error(
      "XPAY_SECRET_KEY is missing from environment variables",
    );
  }

  if (!secretKey.startsWith("sk_test_")) {
    throw new Error("XPay must use a Test Mode secret key");
  }

  return secretKey;
}

function getClientUrl() {
  const clientUrl = process.env.CLIENT_URL;

  if (!clientUrl) {
    throw new Error(
      "CLIENT_URL is missing from environment variables",
    );
  }

  return clientUrl.replace(/\/+$/, "");
}

function toMinorUnits(amount) {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error("Invalid order amount");
  }

  return Math.round(amount * 100);
}

async function createCheckoutSession({ order, user }) {
  if (!order || !order._id || !order.items?.length) {
    throw new Error("A valid order is required");
  }

  if (!user || !user._id) {
    throw new Error("A valid user is required");
  }

  const secretKey = getXPaySecretKey();
  const clientUrl = getClientUrl();

  const lineItems = order.items.map((item) => {
    const itemName = [item.pizza.name, item.size.name]
      .filter(Boolean)
      .join(" - ");

    return {
      priceData: {
        currency: "EGP",
        unitAmount: toMinorUnits(item.unitPrice),
        productData: {
          name: itemName || "Custom Pizza",
        },
      },
      quantity: item.quantity,
    };
  });

  // Include delivery fee so XPay's total matches the order total.
  const deliveryFee = Number(
    order.pricing?.deliveryFee || 0,
  );

  if (deliveryFee > 0) {
    lineItems.push({
      priceData: {
        currency: "EGP",
        unitAmount: toMinorUnits(deliveryFee),
        productData: {
          name: "Delivery Fee",
        },
      },
      quantity: 1,
    });
  }

  const payload = {
    mode: "payment",
    expiresAfterMinutes: 30,

    afterCompletion: {
      type: "redirect",
      redirect: {
        url: `${clientUrl}/payment/return?session_id={CHECKOUT_SESSION_ID}`,
      },
    },

    lineItems,
    customerCreation: "always",

    customerDetails: {
      name:
        order.deliveryAddress?.fullName ||
        user.name ||
        undefined,
      email: user.email || undefined,
      phone: order.deliveryAddress?.phone || undefined,
    },

    metadata: {
      orderId: String(order._id),
      userId: String(user._id),
    },
  };

  const response = await fetch(
    `${XPAY_API_URL}/checkout/sessions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `order-${order._id}`,
      },
      body: JSON.stringify(payload),
    },
  );

  let responseData;

  try {
    responseData = await response.json();
  } catch {
    throw new Error("XPay returned an invalid response");
  }

  if (!response.ok) {
    console.error("XPay checkout creation failed:", {
      status: response.status,
      error: responseData,
    });

    throw new Error(
      responseData?.error?.message ||
        responseData?.message ||
        "Failed to create XPay checkout session",
    );
  }

  if (!responseData.id || !responseData.url) {
    throw new Error(
      "XPay response is missing checkout session details",
    );
  }

  return {
    sessionId: responseData.id,
    checkoutUrl: responseData.url,
    amountTotal: responseData.amountTotal,
    currency: responseData.currency,
    expiresAt: responseData.expiresAt,
  };
}

async function expireCheckoutSession(sessionId) {
  sessionId = validateSessionId(sessionId);

  const secretKey = getXPaySecretKey();

  let response;
  try {
    response = await fetch(
      `${XPAY_API_URL}/checkout/sessions/${encodeURIComponent(sessionId)}/expire`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
      },
    );
  } catch (error) {
    throw new Error(`XPay expiration network error: ${sanitizeErrorText(error.message)}`);
  }

  const data = await readXPayResponse(response, "session expiration");
  return validateCheckoutSession(data, sessionId);
}

async function retrieveCheckoutSession(sessionId) {
  sessionId = validateSessionId(sessionId);
  const secretKey = getXPaySecretKey();
  let response;
  try {
    response = await fetch(
      `${XPAY_API_URL}/checkout/sessions/${encodeURIComponent(sessionId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${secretKey}` },
      },
    );
  } catch (error) {
    throw new Error(`XPay retrieval network error: ${sanitizeErrorText(error.message)}`);
  }
  const data = await readXPayResponse(response, "session retrieval");
  return validateCheckoutSession(data, sessionId);
}

module.exports = {
  createCheckoutSession,
  expireCheckoutSession,
  retrieveCheckoutSession,
  XPayApiError,
};
