export const MAX_PIZZA_IMAGE_BYTES = 5 * 1024 * 1024

export function createPizzaImagePath(extension) {
  const normalizedExtension = String(extension).toLowerCase()
  if (!['jpg', 'png', 'webp'].includes(normalizedExtension)) throw new Error('Unsupported pizza image extension.')
  return `pizza-images/${globalThis.crypto.randomUUID()}.${normalizedExtension}`
}

const signatures = [
  { contentType: 'image/jpeg', extension: 'jpg', matches: (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
  { contentType: 'image/png', extension: 'png', matches: (bytes) => bytes.subarray(0, 8).every((byte, index) => byte === [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a][index]) },
  { contentType: 'image/webp', extension: 'webp', matches: (bytes) => String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP' },
]

export async function inspectPizzaImageFile(file) {
  if (!file || typeof file.slice !== 'function') throw new Error('Choose a JPEG, PNG, or WebP image.')
  if (file.size <= 0 || file.size > MAX_PIZZA_IMAGE_BYTES) throw new Error('Pizza images must be no larger than 5 MB.')
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const detected = signatures.find(({ matches }) => matches(bytes))
  if (!detected) throw new Error('The selected file is not a valid JPEG, PNG, or WebP image.')
  return detected
}
