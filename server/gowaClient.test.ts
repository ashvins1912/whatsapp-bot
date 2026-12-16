import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchGowaQrOrStatus,
  normalizeGowaBaseUrl,
  resolveGowaAssetUrl,
  type GowaClientContext,
} from './gowaClient';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('normalizeGowaBaseUrl and resolveGowaAssetUrl rewrite internal GOWA localhost URLs safely', () => {
  assert.equal(normalizeGowaBaseUrl('http://gowa:3000///'), 'http://gowa:3000');
  assert.equal(
    resolveGowaAssetUrl('http://gowa:3000/', 'http://localhost:3000/statics/qrcode/scan-qr-1.png'),
    'http://gowa:3000/statics/qrcode/scan-qr-1.png'
  );
  assert.equal(
    resolveGowaAssetUrl('http://gowa:3000/gowa', '/statics/qrcode/scan-qr-1.png'),
    'http://gowa:3000/gowa/statics/qrcode/scan-qr-1.png'
  );
});

test('fetchGowaQrOrStatus supports Fiber GOWA v10+ /devices/:id/login and proxies QR PNG with Basic Auth', async () => {
  const calls: Array<{ url: string; method: string; auth?: string }> = [];
  const fakePng = Buffer.from('fake-png-bytes');

  const ctx: GowaClientContext = {
    baseUrl: 'http://gowa:3000',
    basicAuth: 'gowa_admin:secret123',
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = String(init?.method || 'GET');
      const headers = (init?.headers || {}) as Record<string, string>;
      calls.push({ url, method, auth: headers.Authorization });

      if (url.endsWith('/devices/wa-123/status')) {
        return jsonResponse({
          code: 'SUCCESS',
          results: { device_id: 'wa-123', is_connected: false, is_logged_in: false },
        });
      }
      if (url.endsWith('/devices/wa-123/login')) {
        return jsonResponse({
          code: 'SUCCESS',
          results: {
            device_id: 'wa-123',
            qr_link: 'http://localhost:3000/statics/qrcode/scan-qr-abc.png',
            qr_duration: 25,
          },
        });
      }
      if (url.endsWith('/statics/qrcode/scan-qr-abc.png')) {
        return new Response(fakePng, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return jsonResponse({ message: 'Not found' }, 404);
    },
  };

  const res = await fetchGowaQrOrStatus(ctx, 'wa-123');
  assert.equal(res.status, 'QR_READY');
  assert.equal(res.qr_duration, 25);
  assert.equal(res.qr_link, `data:image/png;base64,${fakePng.toString('base64')}`);
  assert.ok(calls.some((c) => c.url === 'http://gowa:3000/statics/qrcode/scan-qr-abc.png' && c.auth?.startsWith('Basic ')));
});

test('fetchGowaQrOrStatus auto-registers missing device on GOWA 404 and falls back to legacy /app/login when needed', async () => {
  let registered = false;
  const ctxAutoReg: GowaClientContext = {
    baseUrl: 'http://gowa:3000',
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = String(init?.method || 'GET');
      if (url.endsWith('/devices/wa-new/status')) {
        return jsonResponse({ message: 'device not found' }, 404);
      }
      if (url.endsWith('/devices/wa-new/login')) {
        if (!registered) return jsonResponse({ message: 'device not found' }, 404);
        return jsonResponse({
          results: {
            qr_link: 'data:image/png;base64,AAAA',
            qr_duration: 30,
          },
        });
      }
      if (url.endsWith('/devices') && method === 'POST') {
        registered = true;
        return jsonResponse({ code: 'SUCCESS' }, 201);
      }
      return jsonResponse({ message: 'Not found' }, 404);
    },
  };

  const autoRes = await fetchGowaQrOrStatus(ctxAutoReg, 'wa-new');
  assert.equal(registered, true);
  assert.equal(autoRes.status, 'QR_READY');
  assert.equal(autoRes.qr_link, 'data:image/png;base64,AAAA');

  // Legacy GOWA (< v10) fallback
  const ctxLegacy: GowaClientContext = {
    baseUrl: 'http://gowa:3000',
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith('/app/login')) {
        return jsonResponse({
          results: {
            is_connected: true,
            jid: '919876543210:12@s.whatsapp.net',
          },
        });
      }
      return jsonResponse({ message: '404 Not Found' }, 404);
    },
  };

  const legacyRes = await fetchGowaQrOrStatus(ctxLegacy, 'wa-legacy');
  assert.equal(legacyRes.status, 'CONNECTED');
  assert.equal(legacyRes.phone_number, '919876543210');
});
