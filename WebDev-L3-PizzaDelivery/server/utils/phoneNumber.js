const PHONE_FORMATTING = /[\s()-]/g;

function normalizePhoneNumber(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^[+]?[\d\s()-]+$/.test(trimmed)) return null;
  const normalized = trimmed.replace(PHONE_FORMATTING, "");
  const digits = normalized.startsWith("+") ? normalized.slice(1) : normalized;
  if (!/^\d{7,15}$/.test(digits)) return null;
  return normalized;
}

module.exports = { normalizePhoneNumber };
