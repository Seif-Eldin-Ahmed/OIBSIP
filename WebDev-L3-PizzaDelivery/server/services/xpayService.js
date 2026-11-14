const XPAY_API_URL = "https://api.xpay.app";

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
  if (!sessionId) {
    throw new Error("XPay checkout session ID is required");
  }

  const secretKey = getXPaySecretKey();

  const response = await fetch(
    `${XPAY_API_URL}/checkout/sessions/${encodeURIComponent(sessionId)}/expire`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
      },
    },
  );

  if (!response.ok) {
    const errorText = await response.text();

    throw new Error(
      `XPay session expiration failed (${response.status}): ${errorText}`,
    );
  }

  return true;
}

module.exports = {
  createCheckoutSession,
  expireCheckoutSession,
};
