const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizePhoneNumber } = require('../utils/phoneNumber');
const Order = require('../models/Order');

test('normalizes valid formatted phone numbers', () => {
  assert.equal(normalizePhoneNumber('+20 100-123-4567'), '+201001234567');
  assert.equal(normalizePhoneNumber('(020) 1234 5678'), '02012345678');
});

test('rejects arbitrary text and implausible digit counts', () => {
  assert.equal(normalizePhoneNumber('phone please'), null);
  assert.equal(normalizePhoneNumber('123456'), null);
  assert.equal(normalizePhoneNumber('+1234567890123456'), null);
});

test('Order schema validates delivery phone values', async () => {
  const order = new Order({ deliveryAddress: { fullName: 'Test', phone: 'not a phone', street: '1', city: 'Cairo' } });
  await assert.rejects(order.validate(), (error) => Boolean(error.errors['deliveryAddress.phone']));
});
