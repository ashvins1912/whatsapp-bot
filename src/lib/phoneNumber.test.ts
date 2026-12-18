import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectCountryFromInternationalInput,
  resolveDefaultDialCountry,
  validatePhoneInput,
} from './phoneNumber';

test('resolveDefaultDialCountry maps currency and region to the right WhatsApp country code', () => {
  assert.equal(resolveDefaultDialCountry('US', 'INR').countryCode, 'IN');
  assert.equal(resolveDefaultDialCountry('US', 'INR').dialCode, '91');
  assert.equal(resolveDefaultDialCountry('IN', 'INR').dialCode, '91');
  assert.equal(resolveDefaultDialCountry('GB', 'GBP').dialCode, '44');
  assert.equal(resolveDefaultDialCountry('FR', 'EUR').dialCode, '33');
  assert.equal(resolveDefaultDialCountry('US', 'AED').dialCode, '971');
  assert.equal(resolveDefaultDialCountry('US', 'USD').dialCode, '1');
});

test('validatePhoneInput normalizes local national numbers using active region dial code', () => {
  const validIn = validatePhoneInput('9876543210', 'IN', { required: true });
  assert.equal(validIn.valid, true);
  assert.equal(validIn.e164, '+919876543210');
  assert.equal(validIn.gowaDigits, '919876543210');

  const validWithZero = validatePhoneInput('09876543210', 'IN', { required: true });
  assert.equal(validWithZero.valid, true);
  assert.equal(validWithZero.e164, '+919876543210');

  const validDoublePrefix = validatePhoneInput('919876543210', 'IN', { required: true });
  assert.equal(validDoublePrefix.valid, true);
  assert.equal(validDoublePrefix.e164, '+919876543210');
});

test('validatePhoneInput rejects incomplete, overly long, or alphabetic phone numbers with clear field feedback', () => {
  const shortIn = validatePhoneInput('98765', 'IN', { required: true });
  assert.equal(shortIn.valid, false);
  assert.ok(shortIn.error?.includes('5 more digits'));
  assert.ok(shortIn.error?.includes('+91'));

  const longIn = validatePhoneInput('987654321099', 'IN', { required: true });
  assert.equal(longIn.valid, false);
  assert.ok(longIn.error?.includes('Too many digits'));

  const alpha = validatePhoneInput('98765abc10', 'IN', { required: true });
  assert.equal(alpha.valid, false);
  assert.ok(alpha.error?.includes('digits'));
});

test('detectCountryFromInternationalInput detects pasted E.164 country codes cleanly', () => {
  const detectedUk = detectCountryFromInternationalInput('+44 7700 900123', 'IN');
  assert.equal(detectedUk?.country.countryCode, 'GB');
  assert.equal(detectedUk?.nationalInput, '7700900123');

  const handle = validatePhoneInput('@customer_vip', 'IN', { allowHandle: true, required: true });
  assert.equal(handle.valid, true);
  assert.equal(handle.isHandle, true);
});
