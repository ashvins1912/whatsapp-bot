import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkGowaDeviceStatus,
  extractGowaDeviceStatus,
  sendGowaTextMessage,
  fetchGowaVoiceAudio,
  clearGowaQrCache,
  fetchGowaQrOrStatus,
  MIN_QR_HOLD_SECONDS,
  normalizeGowaBaseUrl,
  requestGowaPairingCode,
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

test('fetchGowaQrOrStatus holds QR steady for at least 2 minutes and proxies QR PNG with Basic Auth', async () => {
  clearGowaQrCache();
  let loginCallCount = 0;
  const fakePng = Buffer.from('fake-png-bytes');

  const ctx: GowaClientContext = {
    baseUrl: 'http://gowa:3000',
    basicAuth: 'gowa_admin:secret123',
    fetchImpl: async (input) => {
      const url = String(input);

      if (url.endsWith('/devices/wa-123/status')) {
        return jsonResponse({
          code: 'SUCCESS',
          results: { device_id: 'wa-123', is_connected: false, is_logged_in: false },
        });
      }
      if (url.endsWith('/devices/wa-123/login')) {
        loginCallCount += 1;
        return jsonResponse({
          code: 'SUCCESS',
          results: {
            device_id: 'wa-123',
            qr_link: `http://localhost:3000/statics/qrcode/scan-qr-${loginCallCount}.png`,
            qr_duration: 30,
          },
        });
      }
      if (url.includes('/statics/qrcode/scan-qr-')) {
        return new Response(fakePng, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return jsonResponse({ message: 'Not found' }, 404);
    },
  };

  const first = await fetchGowaQrOrStatus(ctx, 'wa-123');
  assert.equal(first.status, 'QR_READY');
  assert.ok(first.qr_duration >= MIN_QR_HOLD_SECONDS);
  assert.equal(first.qr_link, `data:image/png;base64,${fakePng.toString('base64')}`);
  assert.equal(loginCallCount, 1);

  // Second call within 2 minutes must return cached QR without interrupting WhatsApp login handshake
  const second = await fetchGowaQrOrStatus(ctx, 'wa-123');
  assert.equal(loginCallCount, 1);
  assert.equal(second.qr_link, first.qr_link);

  // Explicit forceRefresh requests a fresh QR
  await fetchGowaQrOrStatus(ctx, 'wa-123', null, { forceRefresh: true });
  assert.equal(loginCallCount, 2);

  // Status-only check never calls /login
  const statusOnly = await checkGowaDeviceStatus(ctx, 'wa-123');
  assert.equal(statusOnly.status, 'QR_READY');
  assert.equal(loginCallCount, 2);
});

test('fetchGowaQrOrStatus auto-registers missing device on GOWA 404, falls back to /app/login, and requests pairing code', async () => {
  clearGowaQrCache();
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
      if (url.endsWith('/devices/wa-new/login/code') && method === 'POST') {
        return jsonResponse({ results: { pairing_code: 'ABCD-1234' } });
      }
      return jsonResponse({ message: 'Not found' }, 404);
    },
  };

  const autoRes = await fetchGowaQrOrStatus(ctxAutoReg, 'wa-new');
  assert.equal(registered, true);
  assert.equal(autoRes.status, 'QR_READY');
  assert.equal(autoRes.qr_link, 'data:image/png;base64,AAAA');

  const pairRes = await requestGowaPairingCode(ctxAutoReg, 'wa-new', '+91 98765-43210');
  assert.equal(pairRes.pair_code, 'ABCD-1234');

  // Legacy GOWA (< v10) fallback
  clearGowaQrCache();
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

test('stored JID is not evidence of a connected v10 session', () => {
  assert.equal(extractGowaDeviceStatus({results:{jid:'15550000001@s.whatsapp.net',is_connected:false,is_logged_in:true}}).connected,false);
  assert.equal(extractGowaDeviceStatus({results:{jid:'15550000001@s.whatsapp.net',is_connected:true,is_logged_in:true}}).connected,true);
});
test('send uses device header, Basic Auth, deterministic idempotency, and provider acknowledgement', async () => {
  const ctx: GowaClientContext = {
    baseUrl:'https://gowa.example',basicAuth:'test-user:test-password',
    fetchImpl:async(input,init)=>{
      assert.equal(String(input),'https://gowa.example/send/message');
      assert.equal(init?.method,'POST');
      const headers=new Headers(init?.headers);
      assert.equal(headers.get('X-Device-Id'),'synthetic-device');
      assert.equal(headers.get('Idempotency-Key'),'synthetic-key');
      assert.equal(headers.get('Authorization'),'Basic '+Buffer.from('test-user:test-password').toString('base64'));
      assert.deepEqual(JSON.parse(String(init?.body)),{phone:'15550000002',message:'synthetic text'});
      return jsonResponse({code:'SUCCESS',results:{message_id:'synthetic-provider-id'}});
    }
  };
  await sendGowaTextMessage(ctx,'synthetic-device','15550000002','synthetic text','synthetic-key');
  for (const body of [{},{code:'SUCCESS',results:{}},{code:'FAILED',results:{message_id:'false-positive'}}]) {
    await assert.rejects(sendGowaTextMessage({...ctx,fetchImpl:async()=>jsonResponse(body)},'synthetic-device','15550000002','synthetic text'));
  }
});

test('voice media download stays on fixed GOWA host, authenticates and rejects oversized/invalid data', async () => {
  const ctx: GowaClientContext = {baseUrl:'https://gowa.example',basicAuth:'fixture:fixture',fetchImpl:async(input,init)=>{
    assert.equal(String(input),'https://gowa.example/statics/media/test.ogg');
    assert.equal(init?.redirect,'error');
    assert.equal(new Headers(init?.headers).get('X-Device-Id'),'fixture-device');
    assert.equal(new Headers(init?.headers).get('Authorization'),'Basic '+Buffer.from('fixture:fixture').toString('base64'));
    return new Response('OggSfixture');
  }};
  assert.equal((await fetchGowaVoiceAudio(ctx,'fixture-device','statics/media/test.ogg')).toString(),'OggSfixture');
  await assert.rejects(fetchGowaVoiceAudio(ctx,'fixture-device','https://attacker.invalid/test.ogg'));
  for (const response of [new Response('wrong format'),new Response('',{status:404}),
                           new Response('OggSx',{headers:{'content-length':'3000000'}}),
                           new Response(new Uint8Array(2*1024*1024+1))]) {
    await assert.rejects(fetchGowaVoiceAudio({...ctx,fetchImpl:async()=>response},'fixture-device','statics/media/test.ogg'));
  }
});
