import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import {
  getSupabaseServerConfig,
  isValidSupabaseUrl,
  verifySupabaseAccessToken,
} from './supabaseAuth';

test('isValidSupabaseUrl allows HTTPS URLs and localhost dev URLs while rejecting insecure remote URLs', () => {
  assert.equal(isValidSupabaseUrl('https://xyzcompany.supabase.co'), true);
  assert.equal(isValidSupabaseUrl('http://127.0.0.1:54321'), true);
  assert.equal(isValidSupabaseUrl('http://evil.example.com'), false);
  assert.equal(isValidSupabaseUrl('javascript:alert(1)'), false);
});

test('getSupabaseServerConfig enables Supabase when valid URL and anon key are present', () => {
  const disabled = getSupabaseServerConfig({});
  assert.equal(disabled.enabled, false);

  const enabled = getSupabaseServerConfig({
    VITE_SUPABASE_URL: 'https://demo.supabase.co/',
    VITE_SUPABASE_ANON_KEY: 'public-anon-key',
  });
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.url, 'https://demo.supabase.co');
  assert.equal(enabled.anonKey, 'public-anon-key');
});

test('verifySupabaseAccessToken verifies valid HS256 Supabase JWT and rejects invalid tokens', async () => {
  const secret = 'supabase-test-jwt-secret-key';
  const cfg = {
    enabled: true,
    url: 'https://demo.supabase.co',
    anonKey: 'anon',
    jwtSecret: secret,
  };

  const validToken = jwt.sign(
    {
      sub: '22222222-3333-4444-8555-666666666666',
      email: 'Maya@Company.com',
      aud: 'authenticated',
      user_metadata: { full_name: 'Maya Lin', email_verified: true },
    },
    secret,
    { algorithm: 'HS256', expiresIn: 300 }
  );

  const identity = await verifySupabaseAccessToken(validToken, cfg);
  assert.equal(identity.uid, '22222222-3333-4444-8555-666666666666');
  assert.equal(identity.email, 'maya@company.com');
  assert.equal(identity.name, 'Maya Lin');
  assert.equal(identity.emailVerified, true);

  const unverifiedToken = jwt.sign(
    {
      sub: '33333333-3333-4444-8555-666666666666',
      email: 'unconfirmed@company.com',
      aud: 'authenticated',
      user_metadata: { email_verified: false },
    },
    secret,
    { algorithm: 'HS256', expiresIn: 300 }
  );
  const unverified = await verifySupabaseAccessToken(unverifiedToken, cfg);
  assert.equal(unverified.emailVerified, false);

  const wrongSigToken = jwt.sign(
    { sub: '123', email: 'a@b.com', aud: 'authenticated' },
    'wrong-secret',
    { algorithm: 'HS256', expiresIn: 300 }
  );
  await assert.rejects(() => verifySupabaseAccessToken(wrongSigToken, cfg));
});
