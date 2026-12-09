export function normalizePhoneNumber(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!/^\+?[\d\s()-]+$/.test(trimmed)) return null
  const normalized = trimmed.replace(/[\s()-]/g, '')
  const digits = normalized.startsWith('+') ? normalized.slice(1) : normalized
  return /^\d{7,15}$/.test(digits) ? normalized : null
}
