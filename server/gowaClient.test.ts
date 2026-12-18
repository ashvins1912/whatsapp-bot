import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkGowaDeviceStatus,
  extractGowaDeviceStatus,
  ensureGowaDeviceRegistered,
  PAIRING_REUSE_SECONDS,
  sendGowaTextMessage,
  fetchGowaVoiceAudio,
  clearGowaQrCache,
  fetchGowaQrOrStatus,
  MIN_QR_HOLD_SECONDS,
  normalizeGowaBaseUrl,
  requestGowaPairingCode,
  resolveGowaAssetUrl,
  sendGowaImageMessage,
  sendGowaPresentedReply,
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

test('fetchGowaQrOrStatus auto-registers missing device on GOWA 404 and falls back to /app/login', async () => {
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
      if (url.endsWith('/devices/wa-new') && registered) return jsonResponse({results:{id:'wa-new'}});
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

  await assert.rejects(requestGowaPairingCode(ctxAutoReg, 'wa-new', '+91 98765-43210'), {status:409});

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

test('placeholder registration probes the exact slot, coalesces concurrent creates, and never re-creates an existing device', async () => {
  let creates = 0;
  let exists = false;
  const ctx: GowaClientContext = {baseUrl:'http://register-fixture', fetchImpl:async(input,init)=>{
    const path = new URL(String(input)).pathname;
    if (path === '/devices/slot' && init?.method === 'GET') return exists
      ? jsonResponse({results:{id:'slot',state:'disconnected'}})
      : jsonResponse({message:'device not found'},404);
    if (path === '/devices' && init?.method === 'POST') {
      assert.deepEqual(JSON.parse(String(init.body)),{device_id:'slot'});
      creates++;
      assert.equal(exists,false,'duplicate create would panic in GOWA');
      exists = true;
      return jsonResponse({results:{id:'slot'}});
    }
    throw Error('Unexpected request '+path);
  }};
  await Promise.all(Array.from({length:5},()=>ensureGowaDeviceRegistered(ctx,'slot')));
  await ensureGowaDeviceRegistered(ctx,'slot');
  assert.equal(creates,1);
});

test('registration never creates after auth or network failure, or swallows an unverified duplicate error', async () => {
  for (const status of [401,503]) {
    let calls = 0;
    const ctx: GowaClientContext = {baseUrl:'http://failed-registration',fetchImpl:async()=>{
      calls++; return jsonResponse({message:'unavailable'},status);
    }};
    await assert.rejects(ensureGowaDeviceRegistered(ctx,'slot'),{status});
    assert.equal(calls,1);
  }
  await assert.rejects(ensureGowaDeviceRegistered({baseUrl:'http://unverified-duplicate',fetchImpl:async(input)=>{
    return String(input).endsWith('/slot') ? jsonResponse({},404) : jsonResponse({message:'already exists'},409);
  }},'slot'),{status:409});
});

test('v10.5 phone pairing sends JSON once, reuses the code on repeat and concurrent requests, blocks QR and different phone', async () => {
  let requests = 0;
  let connected = false;
  let release!: () => void;
  const hold = new Promise<void>(resolve=>{release=resolve;});
  const ctx: GowaClientContext = {baseUrl:'http://pair-fixture',fetchImpl:async(input,init)=>{
    const url = new URL(String(input));
    assert.equal(url.search,'','phone number must not be sent in URL');
    if (url.pathname === '/devices/slot') return jsonResponse({results:{id:'slot'}});
    if (url.pathname === '/devices/slot/status') return jsonResponse({results:{is_connected:true,is_logged_in:connected}});
    if (url.pathname === '/devices/slot/login/code') {
      assert.equal(init?.method,'POST');
      assert.deepEqual(JSON.parse(String(init?.body)),{phone:'919876543210'});
      requests++;
      await hold;
      return jsonResponse({results:{pair_code:'ABCD-1234'}});
    }
    assert.fail('Unexpected mutating call '+url.pathname);
  }};
  const a = requestGowaPairingCode(ctx,'slot','+91 98765-43210');
  const b = requestGowaPairingCode(ctx,'slot','919876543210');
  await assert.rejects(requestGowaPairingCode(ctx,'slot','919876543211'),{status:409});
  await assert.rejects(fetchGowaQrOrStatus(ctx,'slot',null,{forceRefresh:true}),{status:409});
  release();
  const results = await Promise.all([a,b]);
  assert.deepEqual(results,[{pair_code:'ABCD-1234',reuse_seconds:PAIRING_REUSE_SECONDS},{pair_code:'ABCD-1234',reuse_seconds:PAIRING_REUSE_SECONDS}]);
  for (let i=0;i<3;i++) assert.equal((await requestGowaPairingCode(ctx,'slot','919876543210')).pair_code,'ABCD-1234');
  assert.equal(requests,1,'repeat clicks must not invalidate the original pairing ref');
  connected=true;
  assert.equal((await checkGowaDeviceStatus(ctx,'slot')).status,'CONNECTED');
  await assert.rejects(requestGowaPairingCode(ctx,'slot','919876543210'),{status:409});
  assert.equal(requests,1);
});

test('ambiguous provider failure is never retried as another phone pairing request', async () => {
  let requests = 0;
  const ctx: GowaClientContext = {baseUrl:'http://pair-timeout',fetchImpl:async(input)=>{
    const url = new URL(String(input));
    if (url.pathname === '/devices/slot') return jsonResponse({results:{id:'slot'}});
    if (url.pathname === '/devices/slot/status') return jsonResponse({results:{is_connected:false,is_logged_in:false}});
    if (url.pathname === '/devices/slot/login/code') {requests++; throw new Error('network timeout after submit');}
    assert.fail('Unexpected fallback '+url.pathname);
  }};
  await assert.rejects(requestGowaPairingCode(ctx,'slot','919876543210'),/network timeout/);
  await assert.rejects(requestGowaPairingCode(ctx,'slot','919876543210'),{status:409});
  await assert.rejects(fetchGowaQrOrStatus(ctx,'slot',null,{forceRefresh:true}),{status:409});
  assert.equal(requests,1);
});

test('phone pairing cannot interrupt a pending or recently issued QR handshake', async () => {
  let release!: () => void;
  const hold = new Promise<void>(resolve=>{release=resolve;});
  let requests=0;
  const ctx: GowaClientContext={baseUrl:'http://qr-exclusive',fetchImpl:async(input)=>{
    const path=new URL(String(input)).pathname;
    if (path.endsWith('/status')) return jsonResponse({results:{is_connected:false,is_logged_in:false}});
    if (path.endsWith('/login')) {
      requests++;
      await hold;
      return jsonResponse({results:{qr_link:'data:image/png;base64,AAAA',qr_duration:30}});
    }
    assert.fail('Unexpected request '+path);
  }};
  const a=fetchGowaQrOrStatus(ctx,'slot');
  const b=fetchGowaQrOrStatus(ctx,'slot',null,{forceRefresh:true});
  await assert.rejects(requestGowaPairingCode(ctx,'slot','919876543210'),{status:409});
  release();
  await Promise.all([a,b]);
  await assert.rejects(requestGowaPairingCode(ctx,'slot','919876543210'),{status:409});
  assert.equal(requests,1);
});

test('a new code is issued only after the prior reuse guard expires', async (t) => {
  let now=Date.now(), requests=0;
  t.mock.method(Date,'now',()=>now);
  const ctx:GowaClientContext={baseUrl:'http://pair-expiry',fetchImpl:async(input)=>{
    const path=new URL(String(input)).pathname;
    if (path==='/devices/slot') return jsonResponse({results:{id:'slot'}});
    if (path.endsWith('/status')) return jsonResponse({results:{is_connected:false,is_logged_in:false}});
    if (path.endsWith('/login/code')) return jsonResponse({results:{pair_code:++requests===1?'ABCD-1234':'ABCD-5678'}});
    assert.fail('Unexpected request '+path);
  }};
  assert.equal((await requestGowaPairingCode(ctx,'slot','919876543210')).pair_code,'ABCD-1234');
  now+=24_000; // original incident: second request was 24 seconds later
  const repeated=await requestGowaPairingCode(ctx,'slot','919876543210');
  assert.equal(repeated.pair_code,'ABCD-1234');
  assert.equal(repeated.reuse_seconds,96);
  assert.equal(requests,1);
  now+=96_001;
  assert.equal((await requestGowaPairingCode(ctx,'slot','919876543210')).pair_code,'ABCD-5678');
  assert.equal(requests,2);
});

test('sendGowaPresentedReply downgrades cleanly to plain text on 404/400 interactive error without masking 503', async () => {
  const calls: string[] = [];
  const ctxFallback: GowaClientContext = {
    baseUrl: 'https://gowa.example',
    fetchImpl: async (input) => {
      const path = new URL(String(input)).pathname;
      calls.push(path);
      if (path === '/send/interactive') {
        return jsonResponse({ code: 'NOT_FOUND', message: 'interactive unsupported' }, 404);
      }
      return jsonResponse({ code: 'SUCCESS', results: { message_id: 'fallback-text-1' } });
    },
  };
  const res = await sendGowaPresentedReply(
    ctxFallback,
    'dev-1',
    '919674222014',
    {
      body: 'Payment prompt',
      buttons: [{ name: 'quick_reply', params: { display_text: 'Confirm & Send', id: 'rw1_' + 'a'.repeat(24) } }],
    },
    'idem-fallback-1'
  );
  assert.equal((res as { results: { message_id: string } }).results.message_id, 'fallback-text-1');
  assert.deepEqual(calls, ['/send/interactive', '/send/message']);

  // Ambiguous 503 from /send/interactive must never fall back to /send/message
  const calls503: string[] = [];
  const ctx503: GowaClientContext = {
    baseUrl: 'https://gowa.example',
    fetchImpl: async (input) => {
      calls503.push(new URL(String(input)).pathname);
      return jsonResponse({ message: 'upstream error' }, 503);
    },
  };
  await assert.rejects(
    sendGowaPresentedReply(
      ctx503,
      'dev-1',
      '919674222014',
      {
        body: 'Payment prompt',
        buttons: [{ name: 'quick_reply', params: { display_text: 'Confirm & Send', id: 'rw1_' + 'b'.repeat(24) } }],
      },
      'idem-503'
    ),
    { status: 503 }
  );
  assert.deepEqual(calls503, ['/send/interactive']);
});

test('sendGowaImageMessage dispatches multipart /send/image with compress=false, supports HTTPS image_url JSON, and sendGowaPresentedReply follows with buttons cleanly', async () => {
  const sampleQr =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const calls: Array<{ path: string; isFormData: boolean; compressField?: string; jsonBody?: unknown }> = [];
  const ctx: GowaClientContext = {
    baseUrl: 'https://gowa.example',
    fetchImpl: async (input, init) => {
      const path = new URL(String(input)).pathname;
      const isFormData = init?.body instanceof FormData;
      const compressField = isFormData ? String((init.body as FormData).get('compress') ?? '') : undefined;
      const jsonBody = !isFormData && typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ path, isFormData, compressField, jsonBody });
      return jsonResponse({ code: 'SUCCESS', results: { message_id: `img-${calls.length}` } });
    },
  };

  const direct = await sendGowaImageMessage(ctx, 'dev-1', '919674222014', sampleQr, 'Order #ORD-1 · ₹100', 'idem-img-1');
  assert.equal((direct as { results: { message_id: string } }).results.message_id, 'img-1');

  const urlDispatch = await sendGowaImageMessage(
    ctx,
    'dev-1',
    '919674222014',
    'https://cdn.example.com/pay-qr.png',
    'Scan QR · ₹100',
    'idem-img-url'
  );
  assert.equal((urlDispatch as { results: { message_id: string } }).results.message_id, 'img-2');

  const presented = await sendGowaPresentedReply(
    ctx,
    'dev-1',
    '919674222014',
    {
      body: 'Payment instructions',
      buttons: [{ name: 'quick_reply', params: { display_text: 'Payment Done', id: 'rw1_' + 'd'.repeat(24) } }],
      image_data_url: sampleQr,
      image_caption: 'Scan QR · ₹100',
    },
    'idem-qr-btn'
  );
  assert.equal((presented as { results: { message_id: string } }).results.message_id, 'img-4');
  assert.equal(calls[0].path, '/send/image');
  assert.equal(calls[0].isFormData, true);
  assert.equal(calls[0].compressField, 'false');

  assert.equal(calls[1].path, '/send/image');
  assert.equal(calls[1].isFormData, false);
  assert.deepEqual(calls[1].jsonBody, {
    phone: '919674222014',
    caption: 'Scan QR · ₹100',
    image_url: 'https://cdn.example.com/pay-qr.png',
    compress: false,
  });

  assert.equal(calls[2].path, '/send/image');
  assert.equal(calls[2].isFormData, true);
  assert.equal(calls[2].compressField, 'false');

  assert.equal(calls[3].path, '/send/interactive');
  assert.equal(calls[3].isFormData, false);
});

test('fetchGowaQrOrStatus handles Render/Docker proxy QR URLs, relative paths, field aliases, octet-stream PNGs, raw tokens, and cold-init retry', async () => {
  const pngHeaderBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  assert.equal(
    resolveGowaAssetUrl('https://relaywa-gowa-tls:3443', 'statics/qrcode/scan-qr-support.png'),
    'https://relaywa-gowa-tls:3443/statics/qrcode/scan-qr-support.png'
  );
  assert.equal(
    resolveGowaAssetUrl('https://relaywa-gowa-tls:3443', 'http://relaywa-gowa:10000/statics/qrcode/scan-qr-support.png'),
    'https://relaywa-gowa-tls:3443/statics/qrcode/scan-qr-support.png'
  );
  assert.equal(
    resolveGowaAssetUrl('https://relaywa-gowa-tls:3443', 'http://[::]:3000/statics/qrcode/scan-qr-support.png'),
    'https://relaywa-gowa-tls:3443/statics/qrcode/scan-qr-support.png'
  );

  // 1. Proxy upstream URL + results.qrcode alias + application/octet-stream PNG + Basic Auth forwarding
  clearGowaQrCache();
  let authHeaderSeen = '';
  const ctxProxy: GowaClientContext = {
    baseUrl: 'https://relaywa-gowa-tls:3443',
    basicAuth: 'gowa_user:gowa_pass',
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith('/devices/support-01aae6/status')) {
        return jsonResponse({ results: { is_connected: false, is_logged_in: false } });
      }
      if (url.endsWith('/devices/support-01aae6/login')) {
        return jsonResponse({
          code: 'SUCCESS',
          results: {
            qrcode: 'http://relaywa-gowa:10000/statics/qrcode/scan-qr-support-01aae6.png',
            qr_duration: 60,
          },
        });
      }
      if (url === 'https://relaywa-gowa-tls:3443/statics/qrcode/scan-qr-support-01aae6.png') {
        authHeaderSeen = new Headers(init?.headers).get('Authorization') || '';
        return new Response(pngHeaderBytes, {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        });
      }
      return jsonResponse({ message: 'Not found' }, 404);
    },
  };
  const proxyQr = await fetchGowaQrOrStatus(ctxProxy, 'support-01aae6');
  assert.equal(proxyQr.status, 'QR_READY');
  assert.equal(proxyQr.qr_link, `data:image/png;base64,${pngHeaderBytes.toString('base64')}`);
  assert.equal(authHeaderSeen, `Basic ${Buffer.from('gowa_user:gowa_pass').toString('base64')}`);

  // 2. Cold-start empty results followed by relative path on retry inside data.qr_link
  clearGowaQrCache();
  let coldCalls = 0;
  const ctxCold: GowaClientContext = {
    baseUrl: 'https://gowa.internal:3443',
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith('/devices/wa-cold/status')) {
        return jsonResponse({ results: { is_connected: false, is_logged_in: false } });
      }
      if (url.endsWith('/devices/wa-cold/login')) {
        coldCalls += 1;
        if (coldCalls === 1) {
          return jsonResponse({ code: 'SUCCESS', results: {} });
        }
        return jsonResponse({
          data: { qr_link: 'statics/qrcode/cold-qr.png' },
        });
      }
      if (url === 'https://gowa.internal:3443/statics/qrcode/cold-qr.png') {
        return new Response(pngHeaderBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return jsonResponse({ message: 'Not found' }, 404);
    },
  };
  const coldRes = await fetchGowaQrOrStatus(ctxCold, 'wa-cold');
  assert.equal(coldCalls, 2);
  assert.equal(coldRes.qr_link, `data:image/png;base64,${pngHeaderBytes.toString('base64')}`);

  // 3. Raw WhatsApp QR token payload rendered locally to PNG data URL
  clearGowaQrCache();
  const ctxToken: GowaClientContext = {
    baseUrl: 'https://gowa.internal:3443',
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith('/devices/wa-tok/status')) {
        return jsonResponse({ results: { is_connected: false, is_logged_in: false } });
      }
      if (url.endsWith('/devices/wa-tok/login')) {
        return jsonResponse({ results: { qr_code: '2@rawWhatsAppPairingTokenExample,12345' } });
      }
      return jsonResponse({ message: 'Not found' }, 404);
    },
  };
  const tokRes = await fetchGowaQrOrStatus(ctxToken, 'wa-tok');
  assert.match(tokRes.qr_link || '', /^data:image\/png;base64,[A-Za-z0-9+/=]+$/);
});

test('checkGowaDeviceStatus handles GOWA status variants, /app/devices fallback, and hydrates missing phone numbers', async () => {
  // Explicit disconnected state with stored JID must NOT be treated as connected
  assert.deepEqual(
    extractGowaDeviceStatus({ results: { state: 'disconnected', jid: '919674222014@s.whatsapp.net' } }),
    { connected: false, phone: '919674222014' }
  );

  // Connected state inside data object with string boolean flags
  assert.deepEqual(
    extractGowaDeviceStatus({
      data: { is_connected: 'true', is_logged_in: 'true', device_jid: '919674222014:4@s.whatsapp.net' },
    }),
    { connected: true, phone: '919674222014' }
  );

  // /status returns connected without phone/jid -> hydrates phone from /devices/:id
  const ctxHydrate: GowaClientContext = {
    baseUrl: 'https://gowa.internal:3443',
    fetchImpl: async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === '/devices/support-01aae6/status') {
        return jsonResponse({ code: 'SUCCESS', results: { is_connected: true, is_logged_in: true } });
      }
      if (path === '/devices/support-01aae6') {
        return jsonResponse({ code: 'SUCCESS', results: { jid: '919674222014:2@s.whatsapp.net' } });
      }
      return jsonResponse({ message: 'Not found' }, 404);
    },
  };
  const hydrated = await checkGowaDeviceStatus(ctxHydrate, 'support-01aae6');
  assert.deepEqual(hydrated, { status: 'CONNECTED', phone_number: '919674222014' });

  // /devices/:id/status and /devices/:id return 404 -> falls back cleanly to /app/devices array
  const ctxAppDevices: GowaClientContext = {
    baseUrl: 'https://gowa.internal:3443',
    fetchImpl: async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === '/app/devices') {
        return jsonResponse({
          code: 'SUCCESS',
          results: [
            { id: 'other-dev', device: '15550000001@s.whatsapp.net', state: 'disconnected' },
            { device_id: 'support-01aae6', device: '919674222014@s.whatsapp.net', state: 'connected' },
          ],
        });
      }
      return jsonResponse({ message: 'Not found' }, 404);
    },
  };
  const legacyAppRes = await checkGowaDeviceStatus(ctxAppDevices, 'support-01aae6');
  assert.deepEqual(legacyAppRes, { status: 'CONNECTED', phone_number: '919674222014' });
});

test('fetchGowaQrOrStatus retries transient PNG 404s, supports CGNAT/qr_image_path, and surfaces non-secret qr_error diagnostics', async () => {
  const pngHeaderBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 8, 9]);

  // 1. Transient 404 on PNG asset followed by 200 PNG + CGNAT 100.64.x.x host rewrite + qr_image_path key
  clearGowaQrCache();
  let pngAttempts = 0;
  let deviceHeaderSeen = '';
  const ctxPngRetry: GowaClientContext = {
    baseUrl: 'https://relaywa-gowa-tls:3443',
    basicAuth: 'user:pass',
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith('/devices/support-b5265e/status')) {
        return jsonResponse({ results: { is_connected: false, is_logged_in: false } });
      }
      if (url.endsWith('/devices/support-b5265e/login')) {
        return jsonResponse({
          code: 'SUCCESS',
          results: {
            qr_image_path: 'http://100.64.12.8:10000/statics/qrcode/scan-qr-support-b5265e.png',
            qr_duration: 30,
          },
        });
      }
      if (url === 'https://relaywa-gowa-tls:3443/statics/qrcode/scan-qr-support-b5265e.png') {
        pngAttempts += 1;
        deviceHeaderSeen = new Headers(init?.headers).get('X-Device-Id') || '';
        if (pngAttempts === 1) {
          return new Response('not flushed yet', { status: 404 });
        }
        return new Response(pngHeaderBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return jsonResponse({ message: 'Not found' }, 404);
    },
  };
  const retriedPng = await fetchGowaQrOrStatus(ctxPngRetry, 'support-b5265e');
  assert.equal(pngAttempts, 2);
  assert.equal(deviceHeaderSeen, 'support-b5265e');
  assert.equal(retriedPng.qr_link, `data:image/png;base64,${pngHeaderBytes.toString('base64')}`);
  assert.equal(retriedPng.qr_error, undefined);

  // 2. Persistent missing QR fields across retries returns qr_link=null with safe diagnostic qr_error
  clearGowaQrCache();
  let emptyLoginCalls = 0;
  const ctxNoQr: GowaClientContext = {
    baseUrl: 'https://relaywa-gowa-tls:3443',
    basicAuth: 'secret-user:secret-pass',
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith('/devices/support-empty/status')) {
        return jsonResponse({ results: { is_connected: false, is_logged_in: false } });
      }
      if (url.endsWith('/devices/support-empty/login')) {
        emptyLoginCalls += 1;
        return jsonResponse({ code: 'SUCCESS', results: { device_id: 'support-empty', qr_duration: 30 } });
      }
      return jsonResponse({ message: 'Not found' }, 404);
    },
  };
  const noQrRes = await fetchGowaQrOrStatus(ctxNoQr, 'support-empty');
  assert.equal(emptyLoginCalls, 4);
  assert.equal(noQrRes.qr_link, null);
  assert.match(noQrRes.qr_error || '', /no QR field/i);
  assert.ok(!(noQrRes.qr_error || '').includes('secret-pass'));
});

