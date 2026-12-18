import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import express from 'express';

const require = createRequire(import.meta.url);
const readRepo = (p: string) => fs.readFileSync(path.resolve(p), 'utf8');

type FlowNode = {
  id: string;
  type: string;
  url?: string;
  method?: string;
  func?: string;
  followRedirects?: boolean;
  scope?: string[];
  wires?: string[][];
};

function runNodeRedFn(
  funcCode: string,
  msg: Record<string, unknown>,
  envMap: Record<string, string>
) {
  const env = { get: (k: string) => envMap[k] };
  // Repository-owned function node code only.
  return new Function('msg', 'env', funcCode)(msg, env);
}

test('Node-RED settings, Dockerfile, and Compose profile are headless and keep n8n intact', () => {
  const settings = require(path.resolve('services/nodered/settings.js'));
  assert.equal(settings.httpAdminRoot, false);
  assert.equal(settings.disableEditor, true);
  assert.equal(settings.httpNodeRoot, '/');
  assert.equal(settings.credentialSecret, false);
  assert.equal(settings.diagnostics.enabled, false);
  assert.equal(settings.telemetry.enabled, false);
  assert.equal(settings.externalModules.autoInstall, false);

  const dockerfile = readRepo('services/nodered/Dockerfile');
  assert.ok(dockerfile.includes('FROM nodered/node-red:4.1.20-22-minimal'));
  assert.ok(dockerfile.includes('NODE_OPTIONS=--max-old-space-size=192'));
  assert.ok(dockerfile.includes('COPY --chown=node-red:node-red services/nodered/settings.js /data/settings.js'));
  assert.ok(dockerfile.includes('COPY --chown=node-red:node-red services/nodered/flows.json /data/flows.json'));
  assert.ok(dockerfile.includes('/healthz/readiness'));

  const compose = readRepo('docker-compose.yml');
  assert.ok(compose.includes('dockerfile: services/n8n/Dockerfile'));
  assert.ok(compose.includes('dockerfile: services/nodered/Dockerfile'));
  assert.ok(compose.includes('profiles: [nodered]'));
});

test('Node-RED flows.json mirrors n8n relay contract with strict field allowlist and error handling', () => {
  const flows = JSON.parse(readRepo('services/nodered/flows.json')) as FlowNode[];
  const byId = new Map(flows.map((n) => [n.id, n]));

  const healthIn = byId.get('nr-health-in');
  const healthFn = byId.get('nr-health-fn');
  assert.equal(healthIn?.url, '/healthz/readiness');
  assert.equal(healthIn?.method, 'get');
  const healthMsg = runNodeRedFn(healthFn!.func!, {}, {});
  assert.equal(healthMsg.statusCode, 200);
  assert.deepEqual(healthMsg.payload, { status: 'ok', relay: 'nodered' });

  const webhookIn = byId.get('nr-webhook-in');
  const prepareFn = byId.get('nr-prepare-req');
  const httpForward = byId.get('nr-http-forward');
  const catchNode = byId.get('nr-catch-forward');
  const errorFn = byId.get('nr-error-fn');

  assert.equal(webhookIn?.url, '/webhook/relaywa-managed-gowa-inbound');
  assert.equal(webhookIn?.method, 'post');
  assert.equal(httpForward?.followRedirects, false);
  assert.deepEqual(catchNode?.scope, ['nr-http-forward']);

  // Customer message forwarded to /process-and-send with extra fields stripped
  const [custOut, custErr] = runNodeRedFn(
    prepareFn!.func!,
    {
      payload: {
        gowa_device_id: 'wa-1',
        sender_phone: '919111222333',
        message_text: 'price',
        message_id: 'm1',
        quoted_message_id: 'q1',
        extra_untrusted: 'drop-me',
      },
      req: { headers: { 'x-internal-secret': 'sec-1', traceparent: '00-abc' } },
    },
    { BACKEND_URL: 'https://api.example.invalid/' }
  );
  assert.equal(custErr, null);
  assert.equal(custOut.url, 'https://api.example.invalid/api/internal/n8n/process-and-send');
  assert.equal(custOut.followRedirects, false);
  assert.equal(custOut.requestTimeout, 30000);
  assert.equal(custOut.headers['x-internal-secret'], 'sec-1');
  assert.equal(custOut.headers.traceparent, '00-abc');
  assert.deepEqual(custOut.payload, {
    gowa_device_id: 'wa-1',
    sender_phone: '919111222333',
    message_text: 'price',
    message_id: 'm1',
    quoted_message_id: 'q1',
  });

  // Owner command forwarded to /owner-command
  const [ownerOut, ownerErr] = runNodeRedFn(
    prepareFn!.func!,
    {
      payload: {
        owner_command: true,
        gowa_device_id: 'wa-1',
        chat_jid: '919876543210@s.whatsapp.net',
        sender_jid: '919876543210@s.whatsapp.net',
        owner_jid: '919876543210@s.whatsapp.net',
        message_id: 'o1',
        message_text: 'price',
        untrusted: 'drop',
      },
      req: { headers: { 'x-internal-secret': 'sec-2' } },
    },
    { BACKEND_URL: 'http://relaywa:3000', RELAYWA_ALLOW_PRIVATE_HTTP: 'true' }
  );
  assert.equal(ownerErr, null);
  assert.equal(ownerOut.url, 'http://relaywa:3000/api/internal/n8n/owner-command');
  assert.equal(ownerOut.payload.untrusted, undefined);

  // Rejects non-HTTPS external BACKEND_URL
  const [badOut, badErr] = runNodeRedFn(
    prepareFn!.func!,
    { payload: { gowa_device_id: 'wa-1' }, req: { headers: {} } },
    { BACKEND_URL: 'http://evil.invalid' }
  );
  assert.equal(badOut, null);
  assert.equal(badErr.statusCode, 503);

  // Upstream catch formatter returns 502
  const errMsg = runNodeRedFn(errorFn!.func!, {}, {});
  assert.equal(errMsg.statusCode, 502);
});

test('INBOUND_RELAY_MODE=nodered dispatches verified GOWA webhooks to Node-RED', async (t) => {
  const origCwd = process.cwd();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relaywa-nodered-mode-'));
  const webhookSecret = 'synthetic-nodered-webhook-secret';
  const internalSecret = 'synthetic-nodered-internal-secret';
  const received: Array<{ url: string; secret: string | string[] | undefined; body: Record<string, unknown> }> = [];

  const mockNodeRed = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    received.push({
      url: req.url || '',
      secret: req.headers['x-internal-secret'],
      body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'),
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ allowed: true, sent: true, deduplicated: false }));
  });
  mockNodeRed.listen(0, '127.0.0.1');
  await once(mockNodeRed, 'listening');
  const nrPort = (mockNodeRed.address() as { port: number }).port;

  process.chdir(tmpDir);
  process.env.NODE_ENV = 'test';
  process.env.N8N_BYPASS_ENABLED = 'false';
  process.env.INBOUND_RELAY_MODE = 'nodered';
  const expectedNrUrl = `http://127.0.0.1:${nrPort}/webhook/relaywa-managed-gowa-inbound`;
  process.env.NODERED_INBOUND_URL = `  ${expectedNrUrl}/  `;
  process.env.N8N_INBOUND_URL = '';
  process.env.INTERNAL_N8N_SECRET = internalSecret;
  process.env.WHATSAPP_WEBHOOK_SECRET = webhookSecret;
  process.env.DATABASE_URL = '';
  process.env.TENANT_RLS_ENABLED = 'false';
  process.env.GOWA_BASE_URL = '';

  const db = await import('./db');
  await db.initDatabase();
  const runtime = await import('./runtime');
  const { registerMessagingRoutes } = await import('./controllers/messaging');

  assert.equal(runtime.INBOUND_RELAY_MODE, 'nodered');
  assert.equal(runtime.ACTIVE_INBOUND_RELAY_URL, expectedNrUrl);

  const app = express();
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  registerMessagingRoutes(app);

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const apiPort = (server.address() as { port: number }).port;

  t.after(() => {
    server.close();
    mockNodeRed.close();
    process.chdir(origCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const payload = Buffer.from(
    JSON.stringify({
      event: 'message',
      device_id: 'wa-nr-dev',
      device_jid: '919876543210@s.whatsapp.net',
      payload: {
        id: 'nr-msg-001',
        from: '919111222333@s.whatsapp.net',
        chat_id: '919111222333@s.whatsapp.net',
        is_from_me: false,
        body: 'hello from customer',
      },
    })
  );
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await fetch(`http://127.0.0.1:${apiPort}/api/webhooks/gowa/inbound`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-webhook-timestamp': ts,
      'x-hub-signature-256':
        'sha256=' + crypto.createHmac('sha256', webhookSecret).update(payload).digest('hex'),
      'x-webhook-signature-256':
        'sha256=' +
        crypto.createHmac('sha256', webhookSecret).update(`${ts}.`).update(payload).digest('hex'),
    },
    body: payload,
  });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { sent: true, deduplicated: false });
  assert.equal(received.length, 1);
  assert.equal(received[0].url, '/webhook/relaywa-managed-gowa-inbound');
  assert.equal(received[0].secret, internalSecret);
  assert.equal(received[0].body.message_text, 'hello from customer');
});
