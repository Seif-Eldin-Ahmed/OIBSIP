import test from 'node:test'
import assert from 'node:assert/strict'
import { createPizzaImagePath, inspectPizzaImageFile, MAX_PIZZA_IMAGE_BYTES } from '../src/utils/pizza-image-file.js'

test('creates randomized upload paths limited to supported image extensions', () => {
  assert.match(createPizzaImagePath('webp'), /^pizza-images\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/i)
  assert.throws(() => createPizzaImagePath('svg'), /Unsupported/)
})

test('detects supported image formats from file bytes rather than the declared MIME type', async () => {
  const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0x00])], { type: 'text/plain' })
  const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' })
  const webp = new Blob([new TextEncoder().encode('RIFFxxxxWEBP')], { type: 'application/octet-stream' })
  assert.equal((await inspectPizzaImageFile(jpeg)).contentType, 'image/jpeg')
  assert.equal((await inspectPizzaImageFile(png)).extension, 'png')
  assert.equal((await inspectPizzaImageFile(webp)).contentType, 'image/webp')
})

test('rejects unsupported content and files larger than 5 MB', async () => {
  await assert.rejects(inspectPizzaImageFile(new Blob(['not an image'])), /not a valid JPEG, PNG, or WebP/)
  await assert.rejects(inspectPizzaImageFile(new Blob([new Uint8Array(MAX_PIZZA_IMAGE_BYTES + 1)])), /no larger than 5 MB/)
})
