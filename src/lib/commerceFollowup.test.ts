import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInteractivePaymentOptions,
  createDefaultPaymentProfile,
  detectFocusedPaymentMode,
  formatPaymentInstructionsText,
  getEnabledPaymentModes,
  isSafeHttpUrl,
  isValidQrImageDataUrl,
  normalizeEcommerceWebhookPayload,
  renderFollowupTemplate,
  sanitizePaymentProfile,
} from './commerceFollowup';

const SAMPLE_PNG_QR =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('URL and QR image validation blocks unsafe scripts and SVG payloads', () => {
  assert.equal(isSafeHttpUrl('https://pay.example.com/inv/101'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>1</script>'), false);

  assert.equal(isValidQrImageDataUrl(SAMPLE_PNG_QR), true);
  assert.equal(isValidQrImageDataUrl('https://cdn.example.com/qr.png'), true);
  assert.equal(isValidQrImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isValidQrImageDataUrl('javascript:alert(1)'), false);
});

test('sanitizePaymentProfile and formatPaymentInstructionsText assemble only valid enabled modes', () => {
  const sanitized = sanitizePaymentProfile({
    business_display_name: 'Maya Crafts',
    payment_link_enabled: true,
    payment_link_url: 'https://pay.mayacrafts.com/order-1042',
    upi_enabled: true,
    upi_id: 'maya@upi',
    upi_payee_name: 'Maya Crafts',
    qr_enabled: true,
    qr_image_data_url: SAMPLE_PNG_QR,
    bank_enabled: true,
    bank_name: 'HDFC Bank',
    bank_account_holder: 'Maya Crafts Studio',
    bank_account_number: '1234567890',
    bank_routing_code: 'HDFC0001234',
    cod_enabled: false,
  });

  const enabled = getEnabledPaymentModes(sanitized);
  assert.deepEqual(enabled, ['payment_link', 'upi', 'qr_code', 'bank_transfer']);

  const allText = formatPaymentInstructionsText(sanitized);
  assert.ok(allText.includes('https://pay.mayacrafts.com/order-1042'));
  assert.ok(allText.includes('maya@upi'));
  assert.ok(allText.includes('HDFC Bank'));
  assert.ok(allText.includes('Payment QR Code attached'));

  const upiOnlyText = formatPaymentInstructionsText(sanitized, { focusMode: 'upi' });
  assert.ok(upiOnlyText.includes('maya@upi'));
  assert.ok(!upiOnlyText.includes('HDFC Bank'));

  const options = buildInteractivePaymentOptions(sanitized);
  assert.equal(options.length, 3);
  assert.equal(detectFocusedPaymentMode('please send qr code scanner'), 'qr_code');
  assert.equal(detectFocusedPaymentMode('gpay upi bhejo'), 'upi');
  assert.equal(detectFocusedPaymentMode('upi ya qr code bhejo #ORD-1048'), null);

  const multiFocusText = formatPaymentInstructionsText(sanitized, {
    focusMode: detectFocusedPaymentMode('upi ya qr code bhejo #ORD-1048'),
  });
  assert.ok(multiFocusText.includes('maya@upi'));
  assert.ok(multiFocusText.includes('Payment QR Code attached'));
});

test('renderFollowupTemplate and normalizeEcommerceWebhookPayload work for Shopify/WooCommerce and payment overrides', () => {
  const shopifyPayload = {
    topic: 'orders/fulfilled_delivered',
    order_number: 1042,
    total_price: '49.00',
    currency: 'USD',
    customer: { first_name: 'Riya', phone: '+14155550199' },
    line_items: [{ title: 'Ceramic Pour-Over Set' }],
    checkout_url: 'https://shop.example.com/pay/1042',
  };

  const normalized = normalizeEcommerceWebhookPayload(shopifyPayload);
  assert.ok(normalized);
  assert.equal(normalized.trigger_type, 'ORDER_DELIVERED');
  assert.equal(normalized.customer_name, 'Riya');
  assert.equal(normalized.order_id, '1042');
  assert.equal(normalized.product_name, 'Ceramic Pour-Over Set');
  assert.equal(normalized.amount_display, 'USD 49.00');
  assert.equal(normalized.custom_payment_link, 'https://shop.example.com/pay/1042');

  const profile = sanitizePaymentProfile({
    ...createDefaultPaymentProfile(),
    upi_enabled: true,
    upi_id: 'shop@upi',
  });
  const paymentText = formatPaymentInstructionsText(profile, {
    custom_payment_link: normalized.custom_payment_link,
    selected_payment_modes: ['payment_link', 'upi'],
  });
  const msg = renderFollowupTemplate({
    template: 'Hi {customer}, pay {amount} for #{order_id} ({product}):\n{payment_details}',
    customerName: normalized.customer_name,
    orderId: normalized.order_id,
    productName: normalized.product_name,
    amountDisplay: normalized.amount_display,
    paymentInstructions: paymentText,
  });
  assert.ok(msg.includes('Hi Riya'));
  assert.ok(msg.includes('#1042'));
  assert.ok(msg.includes('shop@upi'));
  assert.ok(msg.includes('https://shop.example.com/pay/1042'));
});

test('confirmation statuses and owner confirmation mode preferences validate and sanitize cleanly', async () => {
  const mod = await import('./commerceFollowup');
  assert.equal(mod.isValidFollowupStatus('PENDING_CONFIRMATION'), true);
  assert.equal(mod.isValidFollowupStatus('CANCELLED'), true);
  assert.equal(mod.isValidFollowupStatus('UNKNOWN'), false);

  const def = mod.createDefaultPaymentProfile();
  assert.equal(def.owner_confirm_mode, 'smart');
  assert.equal(def.owner_send_self_receipt, true);

  const sanitizedNever = mod.sanitizePaymentProfile({
    owner_confirm_mode: 'never',
    owner_send_self_receipt: false,
  });
  assert.equal(sanitizedNever.owner_confirm_mode, 'never');
  assert.equal(sanitizedNever.owner_send_self_receipt, false);

  const sanitizedInvalid = mod.sanitizePaymentProfile({
    owner_confirm_mode: 'invalid' as unknown as 'smart',
  });
  assert.equal(sanitizedInvalid.owner_confirm_mode, 'smart');
});

test('get qr detection, payment done negation guard, short ref & order extraction, and local currency formatting', async () => {
  const mod = await import('./commerceFollowup');

  assert.equal(mod.detectGetQrMessage('get qr'), true);
  assert.equal(mod.detectGetQrMessage('Please send me the QR code'), true);
  assert.equal(mod.detectGetQrMessage('upi qr please'), true);
  assert.equal(mod.detectGetQrMessage('qr bhejo'), true);
  assert.equal(mod.detectGetQrMessage('payment done'), false);

  assert.equal(mod.detectPaymentDoneMessage('payment done'), true);
  assert.equal(mod.detectPaymentDoneMessage('Paid ₹100 via UPI just now'), true);
  assert.equal(mod.detectPaymentDoneMessage('upi done #ORD-101'), true);
  assert.equal(mod.detectPaymentDoneMessage('not paid yet'), false);
  assert.equal(mod.detectPaymentDoneMessage('payment failed'), false);
  assert.equal(mod.detectPaymentDoneMessage('how to pay?'), false);

  assert.equal(mod.formatShortTaskRef('11111111-2222-3333-4444-555555555555'), '111111');
  assert.equal(mod.formatShortTaskRef('ABC123'), 'ABC123');

  const ids = mod.extractMessageIdentifiers(
    'Payment done for #ORD-901 Ref: E39D85 Ref: 11111111-2222-3333-4444-555555555555'
  );
  assert.deepEqual(ids.uuids, ['11111111-2222-3333-4444-555555555555']);
  assert.deepEqual(ids.shortRefs, ['e39d85']);
  assert.deepEqual(ids.orderIds, ['ORD-901']);

  const profile = mod.sanitizePaymentProfile({
    ...mod.createDefaultPaymentProfile(),
    default_currency: 'INR',
    qr_enabled: true,
    qr_image_data_url: SAMPLE_PNG_QR,
    upi_enabled: true,
    upi_id: 'shop@upi',
  });
  const text = mod.formatPaymentInstructionsText(profile, {
    focusMode: 'qr_code',
    orderId: 'ORD-901',
    amountDisplay: '₹799',
    currencyCode: 'INR',
    taskId: '11111111-2222-3333-4444-555555555555',
    omitLinksInText: true,
  });
  assert.match(text, /Order #ORD-901/);
  assert.match(text, /Amount Due: ₹799/);
  assert.match(text, /Ref: 111111\b/);
  assert.doesNotMatch(text, /11111111-2222-3333-4444-555555555555/);
});
