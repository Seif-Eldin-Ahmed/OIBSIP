import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizePhoneNumber } from '../src/utils/phone-number.js'

test('normalizes valid international and locally formatted phone numbers', () => {
  assert.equal(normalizePhoneNumber('+20 100-123-4567'), '+201001234567')
  assert.equal(normalizePhoneNumber('(020) 1234 5678'), '02012345678')
})

test('rejects arbitrary text and implausible digit counts', () => {
  assert.equal(normalizePhoneNumber('call me maybe'), null)
  assert.equal(normalizePhoneNumber('123456'), null)
  assert.equal(normalizePhoneNumber('+1234567890123456'), null)
  assert.equal(normalizePhoneNumber('++201001234567'), null)
})
