import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpiPaymentUri,
  generateQrPngDataUrl,
  resolvePaymentQrImageDataUrl,
} from './services/paymentQr';
import { createDefaultPaymentProfile, sanitizePaymentProfile } from '../src/lib/commerceFollowup';

const SAMPLE_UPLOADED_QR =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('buildUpiPaymentUri formats amount, currency, payee, order, and short ref cleanly', () => {
  const uri = buildUpiPaymentUri({
    upiId: 'merchant@upi',
    payeeName: 'Maya Studio',
    amountDisplay: '₹1,250.50',
    currencyCode: 'INR',
    orderId: 'ORD-502',
    shortRef: 'AB12CD',
  });
  assert.match(uri, /^upi:\/\/pay\?/);
  assert.match(uri, /pa=merchant%40upi/);
  assert.match(uri, /pn=Maya\+Studio/);
  assert.match(uri, /am=1250\.50/);
  assert.match(uri, /cu=INR/);
  assert.match(uri, /Ref\+AB12CD/);
});

test('resolvePaymentQrImageDataUrl prioritizes uploaded QR and dynamically generates PNG QR for UPI or payment link', async () => {
  const generatedDirect = await generateQrPngDataUrl('https://pay.example.com/inv/900');
  assert.match(generatedDirect, /^data:image\/png;base64,[A-Za-z0-9+/=]+$/);

  const upiOnlyProfile = sanitizePaymentProfile({
    ...createDefaultPaymentProfile(),
    business_display_name: 'Maya Studio',
    default_currency: 'INR',
    upi_enabled: true,
    upi_id: 'maya@upi',
    upi_payee_name: 'Maya Studio',
    qr_enabled: false,
    qr_image_data_url: '',
  });

  const fromUpi = await resolvePaymentQrImageDataUrl({
    profile: upiOnlyProfile,
    amountDisplay: '₹299',
    currencyCode: 'INR',
    orderId: 'ORD-101',
    shortRef: 'E39D85',
  });
  assert.equal(fromUpi.source, 'generated_upi');
  assert.match(fromUpi.qrDataUrl, /^data:image\/png;base64,/);

  const linkOnlyProfile = sanitizePaymentProfile({
    ...createDefaultPaymentProfile(),
    payment_link_enabled: true,
    payment_link_url: 'https://checkout.example.com/order-5',
  });
  const fromLink = await resolvePaymentQrImageDataUrl({ profile: linkOnlyProfile });
  assert.equal(fromLink.source, 'generated_link');
  assert.match(fromLink.qrDataUrl, /^data:image\/png;base64,/);

  const uploadedProfile = sanitizePaymentProfile({
    ...upiOnlyProfile,
    qr_enabled: true,
    qr_image_data_url: SAMPLE_UPLOADED_QR,
  });
  const fromProfile = await resolvePaymentQrImageDataUrl({ profile: uploadedProfile });
  assert.equal(fromProfile.source, 'profile_qr');
  assert.equal(fromProfile.qrDataUrl, SAMPLE_UPLOADED_QR);

  const fromTask = await resolvePaymentQrImageDataUrl({
    profile: uploadedProfile,
    task: { custom_qr_data_url: SAMPLE_UPLOADED_QR },
  });
  assert.equal(fromTask.source, 'task_qr');
  assert.equal(fromTask.qrDataUrl, SAMPLE_UPLOADED_QR);
});
