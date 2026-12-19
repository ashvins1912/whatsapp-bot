import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';

const WEBHOOK_SECRET = 'synthetic-bypass-webhook-secret';

function signBody(raw: Buffer) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  return {
    'x-webhook-timestamp': timestamp,
    'x-hub-signature-256':
      'sha256=' + crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex'),
    'x-webhook-signature-256':
      'sha256=' +
      crypto.createHmac('sha256', WEBHOOK_SECRET).update(`${timestamp}.`).update(raw).digest('hex'),
  };
}

test('N8N_BYPASS_ENABLED=true routes verified GOWA webhooks directly in-process without n8n', async (t) => {
  const origCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relaywa-n8n-bypass-'));
  const sentCalls: Array<{ url: string; body: Record<string, unknown> }> = [];

  const mockGowa = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    sentCalls.push({ url: req.url || '', body });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        code: 'SUCCESS',
        results: { message_id: `mock-msg-${sentCalls.length}` },
      })
    );
  });
  mockGowa.listen(0, '127.0.0.1');
  await once(mockGowa, 'listening');
  const gowaPort = (mockGowa.address() as { port: number }).port;

  process.chdir(tmpDir);
  process.env.NODE_ENV = 'test';
  process.env.RELAYWA_SPLIT_DEPLOYMENT = 'false';
  process.env.N8N_BYPASS_ENABLED = 'true';
  process.env.N8N_INBOUND_URL = 'not-a-valid-url-should-be-ignored';
  delete process.env.INTERNAL_N8N_SECRET;
  process.env.DATABASE_URL = '';
  process.env.JWT_SECRET = 'synthetic-jwt-secret-value-for-bypass-test';
  process.env.DATA_ENCRYPTION_KEY = 'synthetic-data-key-value-for-bypass-test';
  process.env.GOWA_BASIC_AUTH = 'admin:synthetic-pass';
  process.env.ADMIN_BOOTSTRAP_PASSCODE = 'synthetic-admin-passcode';
  process.env.CORS_ALLOWED_ORIGINS = 'https://app.example.invalid';
  process.env.WHATSAPP_WEBHOOK_SECRET = WEBHOOK_SECRET;
  process.env.GOWA_BASE_URL = `http://127.0.0.1:${gowaPort}`;
  process.env.GOWA_PRIVATE_HOST = '127.0.0.1';
  process.env.TENANT_RLS_ENABLED = 'false';
  process.env.SELF_KEYWORD_REPLIES_ENABLED = 'true';

  const db = await import('./db');
  await db.initDatabase();
  const runtime = await import('./runtime');
  const { registerMessagingRoutes } = await import('./controllers/messaging');
  const { registerOwnerCommandRoutes } = await import('./controllers/ownerCommands');

  assert.equal(runtime.N8N_BYPASS_ENABLED, true);
  assert.equal(runtime.INBOUND_RELAY_MODE, 'direct');
  assert.equal(runtime.N8N_INBOUND_URL, '');
  assert.equal(runtime.ACTIVE_INBOUND_RELAY_URL, '');

  const created = await db.createUserWithFreeSubscription(
    'bypass@test.local',
    'hash',
    'Bypass Merchant',
    'USER'
  );
  const device = await db.createDeviceRecord(
    created.user.id,
    'wa-bypass-dev',
    'WHATSAPP_GOWA',
    'CONNECTED',
    { business_mode: 'support' }
  );
  await db.updateDeviceConnection(device.id, 'CONNECTED', '+919876543210');
  await db.updateDeviceConfig(device.id, created.user.id, {
    bot_active: true,
    welcome_message: '',
    system_prompt: '',
    keyword_rules: [
      { id: 'rule-hi', trigger: 'price', reply: 'Our standard plan is INR 499.', matchType: 'contains' },
    ],
  });

  const app = express();
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  registerOwnerCommandRoutes(app);
  registerMessagingRoutes(app);

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const apiPort = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${apiPort}`;

  t.after(async () => {
    server.close();
    mockGowa.close();
    process.chdir(origCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. Invalid signature is still rejected with 401
  const badRes = await fetch(`${baseUrl}/api/webhooks/gowa/inbound`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ event: 'message', device_id: 'wa-bypass-dev' }),
  });
  assert.equal(badRes.status, 401);

  // 2. Verified customer message routes directly to processInbound and replies via GOWA
  const customerPayload = Buffer.from(
    JSON.stringify({
      event: 'message',
      device_id: 'wa-bypass-dev',
      device_jid: '919876543210@s.whatsapp.net',
      payload: {
        id: 'bypass-in-001',
        from: '919111222333@s.whatsapp.net',
        chat_id: '919111222333@s.whatsapp.net',
        is_from_me: false,
        body: 'price please',
      },
    })
  );
  const customerRes = await fetch(`${baseUrl}/api/webhooks/gowa/inbound`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...signBody(customerPayload) },
    body: customerPayload,
  });
  assert.equal(customerRes.status, 200);
  const customerJson = (await customerRes.json()) as Record<string, unknown>;
  assert.equal(customerJson.sent, true);
  assert.equal(customerJson.allowed, true);
  assert.equal(sentCalls.length, 1);

  // 3. Verified owner self-chat command routes directly to handleNormalizedOwnerCommand
  const ownerPayload = Buffer.from(
    JSON.stringify({
      event: 'message',
      device_id: 'wa-bypass-dev',
      device_jid: '919876543210@s.whatsapp.net',
      payload: {
        id: 'bypass-owner-001',
        from: '919876543210@s.whatsapp.net',
        chat_id: '919876543210@s.whatsapp.net',
        is_from_me: true,
        body: 'price',
      },
    })
  );
  const ownerRes = await fetch(`${baseUrl}/api/webhooks/gowa/inbound`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...signBody(ownerPayload) },
    body: ownerPayload,
  });
  assert.equal(ownerRes.status, 200);
  const ownerJson = (await ownerRes.json()) as Record<string, unknown>;
  assert.equal(ownerJson.handled, true);
  assert.equal(ownerJson.sent, true);
  assert.equal(sentCalls.length, 2);
  for (const call of sentCalls) {
    assert.equal(call.url, '/send/interactive');
    const btns = call.body.buttons as Array<{ name: string; params: { display_text: string } }>;
    assert.ok(btns.length >= 1 && btns.length <= 3);
    assert.ok(btns.every((b) => b.name === 'quick_reply'));
    assert.doesNotMatch(String(call.body.body || ''), /Reply with a keyword:/);
  }
});
