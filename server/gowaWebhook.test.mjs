import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { verifyGowaWebhook, normalizeGowaWebhook, validateN8nInboundUrl,
  dispatchToN8n, deliveryKey, gowaSendMessageId, N8N_PATH, GOWA_INGRESS_PATH } from './gowaWebhook.mjs';

const secret = 'synthetic-test-signing-key-only';
const time = 1760000000000;
const fixture = { event: 'message', device_id: 'test-device-a', device_jid:'15550000001@s.whatsapp.net',
  payload: { id: 'synthetic-inbound-001', from: '15550000002@s.whatsapp.net',
    chat_id: '15550000002@s.whatsapp.net', is_from_me: false, body: 'synthetic test text' } };
const normalized = { gowa_device_id:'test-device-a', sender_phone:'15550000002',
  message_text:'synthetic test text', message_id:'synthetic-inbound-001' };

function sign(body, timestamp = String(time / 1000)) {
  return { 'x-webhook-timestamp':timestamp,
    'x-hub-signature-256':'sha256='+createHmac('sha256',secret).update(body).digest('hex'),
    'x-webhook-signature-256':'sha256='+createHmac('sha256',secret).update(timestamp+'.').update(body).digest('hex') };
}
const raw = Buffer.from(JSON.stringify(fixture, null, 2));

test('official v10.5 nested text event verifies and maps exact fields', ()=>{
  assert.equal(verifyGowaWebhook(raw,sign(raw),secret,time),true);
  assert.deepEqual(normalizeGowaWebhook(JSON.parse(raw)),{kind:'message',body:normalized});
});
test('signature rejects missing, wrong, tampered, malformed, stale, and future requests', ()=>{
  const signed=sign(raw);
  assert.equal(verifyGowaWebhook(raw,{},secret,time),false);
  assert.equal(verifyGowaWebhook(raw,signed,'wrong',time),false);
  assert.equal(verifyGowaWebhook(Buffer.from(JSON.stringify(fixture)),signed,secret,time),false);
  assert.equal(verifyGowaWebhook(raw,{...signed,'x-hub-signature-256':'sha256=zz'},secret,time),false);
  assert.equal(verifyGowaWebhook(raw,{...signed,'x-webhook-signature-256':undefined},secret,time),false);
  assert.equal(verifyGowaWebhook(raw,signed,secret,time+301000),false);
  assert.equal(verifyGowaWebhook(raw,signed,secret,time-301000),false);
  assert.equal(verifyGowaWebhook(raw,signed,'',time),false);
});
test('filters outbound loops, group chat even when sender is individual, status, inconsistent LID, media and other events', ()=>{
  for (const patch of [{is_from_me:true},{chat_id:'123@g.us'},{chat_id:'status@broadcast'},
    {from:'123456789@lid'},{body:''},{body:undefined}]) {
    assert.equal(normalizeGowaWebhook({...fixture,payload:{...fixture.payload,...patch}}).kind,'ignored');
  }
  assert.equal(normalizeGowaWebhook({...fixture,event:'message.ack'}).kind,'ignored');
});
test('rejects malformed fields, missing IDs and oversized text', ()=>{
  for(const patch of [{is_from_me:undefined},{id:''},{id:'x'.repeat(201)},{body:'x'.repeat(1001)},{from:undefined}]) {
    assert.equal(normalizeGowaWebhook({...fixture,payload:{...fixture.payload,...patch}}).kind,'invalid');
  }
  assert.equal(normalizeGowaWebhook({...fixture,device_id:''}).kind,'invalid');
  assert.equal(normalizeGowaWebhook({...fixture,payload:null}).kind,'invalid');
  assert.equal(normalizeGowaWebhook({message_id:'legacy-flat'}).kind,'invalid');
});
test('n8n relay forwards only exact normalized payload and internal header; redirects and timeouts guarded',async()=>{
  const result=await dispatchToN8n('http://n8n:5678'+N8N_PATH,'internal-fixture',normalized,async(url,options)=>{
    assert.equal(url,'http://n8n:5678/webhook/relaywa-managed-gowa-inbound');
    assert.equal(options.headers['x-internal-secret'],'internal-fixture');
    assert.equal(options.redirect,'error');
    assert.equal(options.method,'POST');
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(options.body),normalized);
    return Response.json({sent:true,allowed:true});
  });
  assert.deepEqual(result,{sent:true,deduplicated:false});
});
test('n8n unavailable, unauthorized, malformed or misleading success cannot become sent',async()=>{
  for(const response of [new Response('unauthorized',{status:401}),Response.json({}),
      Response.json({sent:true,allowed:false}),Response.json({sent:true}),new Response('not json')]){
    await assert.rejects(dispatchToN8n('http://n8n:5678'+N8N_PATH,'key',normalized,async()=>response));
  }
  await assert.rejects(dispatchToN8n('http://n8n:5678'+N8N_PATH,'key',normalized,async()=>{throw Error('timeout')}));
  assert.deepEqual(await dispatchToN8n('http://n8n:5678'+N8N_PATH,'key',normalized,
    async()=>Response.json({deduplicated:true,sent:true})),{sent:true,deduplicated:true});
});
test('fixed n8n URL rejects alternate endpoints, credentials and query strings',()=>{
  for(const url of ['https://user:pass@host'+N8N_PATH,'https://host/webhook-test/gowa-inbound',
    'ftp://host'+N8N_PATH,'https://host'+N8N_PATH+'?redirect=bad']) assert.throws(()=>validateN8nInboundUrl(url));
});
test('GOWA success requires provider ID and success code; deterministic delivery keys are tenant scoped',()=>{
  assert.equal(gowaSendMessageId({code:'SUCCESS',results:{message_id:'fake-provider-id'}}),'fake-provider-id');
  for(const value of [{},{code:'SUCCESS',results:{}},{code:'ERROR',results:{message_id:'fake-id'}},
    {code:'SUCCESS',results:{schedule_id:'scheduled'}}]) assert.throws(()=>gowaSendMessageId(value));
  assert.equal(deliveryKey('a','b'),deliveryKey('a','b'));
  assert.notEqual(deliveryKey('a','b'),deliveryKey('other','b'));
  assert.notEqual(deliveryKey('a','b'.repeat(200)),deliveryKey('a','b'.repeat(199)+'c'));
  assert.match(deliveryKey('a','b'),/^relaywa-[a-f0-9]{64}$/);
});
const read=(p)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const workflow=JSON.parse(read('n8n/multi-tenant-gowa-n8n.json'));
const evaluate=(expr,$json,$env={})=>{
  assert.ok(expr.startsWith('={{') && expr.endsWith('}}'));
  // Repository-owned expressions only; never evaluate external workflow/user input.
  return new Function('$json','$env','return ('+expr.slice(3,-2)+')')($json,$env);
};
test('mandatory workflow JSON: IDs, names, types, graph, production path and auth forwarding',()=>{
  assert.equal(workflow.id,'RelayWAGowaInbound');
  assert.equal(workflow.nodes.length,2);
  assert.equal(new Set(workflow.nodes.map(n=>n.id)).size,workflow.nodes.length);
  assert.equal(new Set(workflow.nodes.map(n=>n.name)).size,workflow.nodes.length);
  const [trigger,http]=workflow.nodes;
  assert.equal(trigger.type,'n8n-nodes-base.webhook');
  assert.equal(trigger.parameters.httpMethod,'POST');
  assert.equal('/webhook/'+trigger.parameters.path,N8N_PATH);
  assert.equal(trigger.parameters.responseMode,'lastNode');
  assert.equal(http.type,'n8n-nodes-base.httpRequest');
  assert.equal(http.parameters.method,'POST');
  assert.deepEqual(workflow.connections,{[trigger.name]:{main:[[{node:http.name,type:'main',index:0}]]}});
  const input={body:{...normalized,extra:'not forwarded'},headers:{'x-internal-secret':'fixture'}};
  assert.equal(evaluate(http.parameters.url,input,{BACKEND_URL:'https://api.example/'}),'https://api.example/api/internal/n8n/process-and-send');
  assert.deepEqual(JSON.parse(evaluate(http.parameters.jsonBody,input)),normalized);
  const auth=http.parameters.headerParameters.parameters.find(p=>p.name==='x-internal-secret');
  assert.equal(evaluate(auth.value,input),'fixture');
  assert.equal(evaluate(auth.value,{headers:{}}),'');
  assert.equal(http.parameters.options.timeout,30000);
  assert.equal(workflow.settings.saveDataSuccessExecution,'none');
  assert.equal(workflow.settings.saveDataErrorExecution,'none');
  assert.equal(workflow.settings.saveManualExecutions,false);
});
test('deployment config keeps ingress, workflow route, v10.5 and shared signing key aligned',()=>{
  const compose=read('docker-compose.yml'),render=read('render.yaml'),start=read('services/n8n/start.sh');
  assert.ok(compose.includes('WHATSAPP_WEBHOOK: http://relaywa:3000'+GOWA_INGRESS_PATH));
  assert.ok(compose.includes('N8N_INBOUND_URL: http://n8n:5678'+N8N_PATH));
  assert.equal((compose.match(/WHATSAPP_WEBHOOK_SECRET: \$\{WHATSAPP_WEBHOOK_SECRET:/g)||[]).length,2);
  assert.ok(compose.includes('dockerfile: services/n8n/Dockerfile'));
  assert.ok(compose.includes('RELAYWA_ALLOW_PRIVATE_HTTP: "true"'));
  assert.ok(render.includes('key: N8N_INBOUND_URL'));
  assert.equal((render.match(/fromGroup: relaywa-gowa-signing/g)||[]).length,2);
  assert.ok(render.includes('key: WHATSAPP_WEBHOOK_SECRET'));
  assert.ok(start.includes('n8n publish:workflow --id=RelayWAGowaInbound'));
  assert.ok(start.includes('sha256sum "$workflow"'));
  assert.ok(start.includes('export N8N_DISABLE_UI=true'));
  assert.ok(start.includes('export N8N_PUBLIC_API_DISABLED=true'));
  for (const df of [read('services/n8n/Dockerfile'), read('n8n/Dockerfile')]) {
    assert.ok(df.includes('FROM ghcr.io/n8n-io/n8n:latest'));
    assert.ok(!df.includes('docker.n8n.io/'));
    assert.ok(df.includes('N8N_DISABLE_UI=true'));
    assert.ok(df.includes('N8N_PUBLIC_API_DISABLED=true'));
    assert.ok(df.includes('N8N_PUBLIC_API_SWAGGERUI_DISABLED=true'));
    assert.ok(df.includes('N8N_METRICS=false'));
    assert.ok(df.includes('EXECUTIONS_DATA_PRUNE=true'));
    assert.ok(df.includes('EXECUTIONS_DATA_MAX_AGE=24'));
    assert.ok(df.includes('NODE_OPTIONS=--max-old-space-size=384'));
  }
  assert.ok(start.includes('export EXECUTIONS_DATA_PRUNE=true'));
  assert.ok(start.includes('export EXECUTIONS_DATA_MAX_AGE=24'));
  assert.ok(start.includes('export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=384}"'));
  assert.ok(start.includes('marker matched but RelayWAGowaInbound is missing or inactive'));
  assert.ok(start.includes('RelayWA n8n: RelayWAGowaInbound is published and active.'));
  assert.ok(compose.includes('N8N_DISABLE_UI: "true"'));
  assert.ok(compose.includes('N8N_PUBLIC_API_DISABLED: "true"'));
  assert.ok(compose.includes('EXECUTIONS_DATA_PRUNE: "true"'));
  assert.ok(compose.includes('EXECUTIONS_DATA_MAX_AGE: "24"'));
  assert.ok(render.includes('key: N8N_DISABLE_UI'));
  assert.ok(render.includes('key: N8N_PUBLIC_API_DISABLED'));
  assert.ok(render.includes('key: EXECUTIONS_DATA_PRUNE'));
  assert.ok(render.includes('key: NODE_OPTIONS'));
  const devicesController = read('server/controllers/devices.ts');
  const guideView = read('src/components/AutomationGuideView.tsx');
  assert.ok(!devicesController.includes('/api/n8n/workflow'));
  assert.ok(!guideView.includes('/api/n8n/workflow'));
  assert.ok(!guideView.includes('/api/internal/n8n'));
  assert.ok(!guideView.includes('INTERNAL_N8N_SECRET'));
  assert.ok(read('services/gowa/Dockerfile').includes(':v10.5.0'));
  assert.ok(read('server/controllers/messaging.ts').includes("app.post('"+GOWA_INGRESS_PATH+"'"));
});

test('CI registry isolation sets runner-dependent paths within a step',()=>{
  const ci=read('.github/workflows/render-build.yml');
  assert.ok(!ci.includes('DOCKER_CONFIG: ${{ runner.temp }}'));
  assert.ok(ci.includes('DOCKER_CONFIG="$RUNNER_TEMP/relaywa-docker"'));
  assert.ok(ci.includes('>> "$GITHUB_ENV"'));
});

test('direct LID chats retain their complete address; never convert an LID into a phone number',()=>{
  const lid='123456789012345@lid';
  const p={...fixture.payload,from:lid,chat_id:lid};
  const event=normalizeGowaWebhook({...fixture,payload:p});
  assert.equal(event.kind,'message');
  assert.equal(event.body.sender_phone,lid);
  assert.equal(normalizeGowaWebhook({...fixture,payload:{...p,chat_id:'123@g.us'}}).kind,'ignored');
  assert.equal(normalizeGowaWebhook({...fixture,payload:{...p,chat_id:'15550000002@s.whatsapp.net'}}).kind,'ignored');
  assert.equal(normalizeGowaWebhook({...fixture,payload:{...fixture.payload,chat_id:lid,from_lid:lid}}).body.sender_phone,'15550000002');
  assert.equal(normalizeGowaWebhook({...fixture,payload:{...fixture.payload,from:'1234567890123456@s.whatsapp.net'}}).kind,'ignored');
});
test('valid skipped response preserves reason without leaking arbitrary provider text',async()=>{
  const call=(response)=>dispatchToN8n('http://n8n:5678'+N8N_PATH,'key',normalized,async()=>Response.json(response));
  assert.deepEqual(await call({allowed:false,sent:false,reason:'BOT_INACTIVE'}),{sent:false,deduplicated:false,reason:'BOT_INACTIVE'});
  assert.deepEqual(await call({allowed:false,sent:false,reason:'private text'}),{sent:false,deduplicated:false});
});

test('signed GOWA audio payload maps strict relative path and n8n forwards it without text',()=>{
  const audioPath='statics/media/1752404905-b9393cd1-8546-4df9-8a60-ee3276036aba.ogg';
  const event={...fixture,payload:{...fixture.payload,body:undefined,audio:audioPath}};
  const bytes=Buffer.from(JSON.stringify(event));
  assert.ok(verifyGowaWebhook(bytes,sign(bytes),secret,time));
  const result=normalizeGowaWebhook(event);
  const expected={gowa_device_id:normalized.gowa_device_id,sender_phone:normalized.sender_phone,message_id:normalized.message_id,audio_path:audioPath};
  assert.deepEqual(result,{kind:'message',body:expected});
  assert.deepEqual(JSON.parse(evaluate(workflow.nodes[1].parameters.jsonBody,{body:expected})),expected);
  for(const audio of ['https://evil.invalid/a.ogg','statics/media/../a.ogg',{url:'https://evil.invalid/a.ogg'}]){
    assert.equal(normalizeGowaWebhook({...event,payload:{...event.payload,audio}}).kind,'invalid');
  }
  assert.equal(normalizeGowaWebhook({...event,payload:{...event.payload,is_from_me:true}}).kind,'ignored');
  assert.equal(normalizeGowaWebhook({...event,payload:{...event.payload,chat_id:'123@g.us'}}).kind,'ignored');
});

test('queue acknowledgement is not reported as a successful provider send',async()=>{
  const response=()=>Promise.resolve(new Response(JSON.stringify({queued:true,sent:false,deduplicated:false}),{status:202}));
  assert.deepEqual(await dispatchToN8n('http://n8n:5678/webhook/relaywa-managed-gowa-inbound','secret',{},response),
    {queued:true,sent:false,deduplicated:false});
  const invalid=()=>Promise.resolve(new Response(JSON.stringify({queued:true,sent:true}),{status:202}));
  await assert.rejects(dispatchToN8n('http://n8n:5678/webhook/relaywa-managed-gowa-inbound','secret',{},invalid));
});

test('GOWA metadata and native selection reach n8n without URL or display text',()=>{
  const id='rw1_'+'a'.repeat(24);
  for (const [input,expected] of [
    [{audio:{url:'https://example.invalid/secret'}},{audio_only:true}],
    [{selection:{kind:'interactive',selected_id:id}},{selection_id:id}],
    [{interactive_reply:{kind:'native_flow',response_json:JSON.stringify({id})}},{selection_id:id}],
  ]) {
    const event=normalizeGowaWebhook({...fixture,payload:{...fixture.payload,...input}},true);
    assert.equal(event.kind,'message');
    const {message_text,...base}=normalized;
    assert.deepEqual(event.body,{...base,...expected});
    assert.deepEqual(JSON.parse(evaluate(workflow.nodes[1].parameters.jsonBody,{body:event.body})),event.body);
  }
  for(const input of [{selection:{kind:'list',selected_id:'unknown'}},{interactive_reply:{kind:'native_flow',response_json:'{'}}])
    assert.equal(normalizeGowaWebhook({...fixture,payload:{...fixture.payload,...input}},true).kind,'ignored');
});

test('owner commands require explicit enable and verified phone-origin text, never API echoes',async()=>{
  const owner='919999999999@s.whatsapp.net';
  const event={...fixture,device_jid:owner,payload:{...fixture.payload,is_from_me:true,from:owner,chat_id:owner,body:'remind +15550000002'}};
  assert.equal(normalizeGowaWebhook(event,true).kind,'ignored');
  const result=normalizeGowaWebhook(event,true,true);
  assert.equal(result.kind,'owner');
  assert.deepEqual(result.body,{owner_command:true,gowa_device_id:fixture.device_id,chat_jid:owner,sender_jid:owner,owner_jid:owner,message_id:fixture.payload.id,message_text:'remind +15550000002'});
  for(const patch of [{source:'api'},{chat_id:'123@g.us'},{from:'15550000002@s.whatsapp.net'},{audio:'statics/media/file.ogg'}])
    assert.equal(normalizeGowaWebhook({...event,payload:{...event.payload,...patch}},true,true).kind,'ignored');
  assert.equal(normalizeGowaWebhook({...event,source:'api'},true,true).kind,'ignored');
  const http=workflow.nodes[1].parameters;
  const input={body:{...result.body,untrusted:'discard'},headers:{'x-internal-secret':'fixture'}};
  assert.equal(evaluate(http.url,input,{BACKEND_URL:'https://api.example/'}),'https://api.example/api/internal/n8n/owner-command');
  assert.deepEqual(JSON.parse(evaluate(http.jsonBody,input)),result.body);
  assert.equal(evaluate(http.headerParameters.parameters[0].value,{headers:{}}),'');
  const ack=await dispatchToN8n('http://n8n:5678'+N8N_PATH,'key',result.body,async()=>Response.json({handled:true,allowed:true,sent:true,reason:'OWNER_CUSTOMER_SENT'}));
  assert.deepEqual(ack,{handled:true,sent:true,deduplicated:false,reason:'OWNER_CUSTOMER_SENT'});
});


test('legacy configured n8n route is migrated without forwarding secrets or customer text to the old webhook', async()=>{
  const legacy='http://n8n:5678/webhook/gowa-inbound';
  assert.equal(validateN8nInboundUrl(legacy),'http://n8n:5678'+N8N_PATH);
  assert.deepEqual(await dispatchToN8n(legacy,'fixture',normalized,async(url,options)=>{
    assert.equal(url,'http://n8n:5678'+N8N_PATH);
    assert.equal(options.headers['x-internal-secret'],'fixture');
    return Response.json({sent:true,allowed:true});
  }),{sent:true,deduplicated:false});
});

test('self keyword routing is independent of owner commerce commands and rejects API echoes and customer-chat outgoing text',()=>{
  const owner='919999999999@s.whatsapp.net';
  const event={...fixture,device_jid:owner,payload:{...fixture.payload,is_from_me:true,from:owner,chat_id:owner,body:'PRICE'}};
  assert.equal(normalizeGowaWebhook(event,true,false,true).kind,'owner');
  assert.equal(normalizeGowaWebhook(event,true,false,false).kind,'ignored');
  for(const patch of [{source:'api'},{chat_id:'15550000002@s.whatsapp.net'},{chat_id:'123@g.us'},{from:'15550000002@s.whatsapp.net'}])
    assert.equal(normalizeGowaWebhook({...event,payload:{...event.payload,...patch}},true,false,true).kind,'ignored');
  assert.equal(normalizeGowaWebhook({...event,payload:{...event.payload,is_from_me:false,source:'api'}},true,false,true).kind,'ignored');
});

test('chained owner self-messages up to 2000 characters are accepted and reject > 2000 characters', () => {
  const owner = '919999999999@s.whatsapp.net';
  const longChain = Array.from({ length: 30 }, (_, idx) => `+91 96742 220${String(idx).padStart(2, '0')} due 100`).join('\n');
  assert.ok(longChain.length > 500 && longChain.length <= 2000);
  const okEvent = {
    ...fixture,
    device_jid: owner,
    payload: { ...fixture.payload, is_from_me: true, from: owner, chat_id: owner, body: longChain },
  };
  assert.equal(normalizeGowaWebhook(okEvent, true, true).kind, 'owner');
  const tooLongEvent = {
    ...fixture,
    device_jid: owner,
    payload: { ...fixture.payload, is_from_me: true, from: owner, chat_id: owner, body: 'x'.repeat(2001) },
  };
  assert.equal(normalizeGowaWebhook(tooLongEvent, true, true).kind, 'invalid');
});

test('owner self-chat interactive button selections route to owner_command while customer-chat selections remain customer replies', () => {
  const owner = '919999999999@s.whatsapp.net';
  const id = 'rw1_' + 'b'.repeat(24);
  const selfButtonEvent = {
    ...fixture,
    device_jid: owner,
    payload: {
      ...fixture.payload,
      is_from_me: true,
      from: owner,
      chat_id: owner,
      body: undefined,
      selection: { kind: 'interactive', selected_id: id },
    },
  };
  const result = normalizeGowaWebhook(selfButtonEvent, true, true);
  assert.equal(result.kind, 'owner');
  assert.equal(result.body.selection_id, id);

  // Selection from owner inside a customer chat is ignored as an owner button
  const customerChatButton = {
    ...selfButtonEvent,
    payload: { ...selfButtonEvent.payload, chat_id: '15550000002@s.whatsapp.net' },
  };
  assert.equal(normalizeGowaWebhook(customerChatButton, true, true).kind, 'ignored');
});

test('multi-device companion JID suffixes (:0) on owner self-messages and button taps normalize and forward selection_id via n8n', () => {
  const ownerDeviceJid = '919876543210:0@s.whatsapp.net';
  const selfChatJid = '919876543210@s.whatsapp.net';
  const textEvent = {
    ...fixture,
    device_jid: ownerDeviceJid,
    payload: {
      ...fixture.payload,
      is_from_me: true,
      from: ownerDeviceJid,
      chat_id: selfChatJid,
      body: '9674222014 payment due amount of 100',
    },
  };
  const normalizedText = normalizeGowaWebhook(textEvent, true, true);
  assert.equal(normalizedText.kind, 'owner');
  assert.equal(normalizedText.body.message_text, '9674222014 payment due amount of 100');

  const btnId = 'rw1_' + 'c'.repeat(24);
  const buttonEvent = {
    ...fixture,
    device_jid: selfChatJid,
    payload: {
      ...fixture.payload,
      is_from_me: true,
      from: '919876543210:12@s.whatsapp.net',
      chat_id: selfChatJid,
      body: undefined,
      interactive_reply: { kind: 'native_flow', response_json: JSON.stringify({ id: btnId }) },
    },
  };
  const normalizedBtn = normalizeGowaWebhook(buttonEvent, true, true);
  assert.equal(normalizedBtn.kind, 'owner');
  assert.equal(normalizedBtn.body.selection_id, btnId);
  const http = workflow.nodes[1].parameters;
  assert.deepEqual(
    JSON.parse(evaluate(http.jsonBody, { body: normalizedBtn.body, headers: {} })),
    normalizedBtn.body
  );
});

test('customer reply webhooks forward quoted_message_id and sender_lid when present', () => {
  const quotedEvent = {
    ...fixture,
    payload: {
      ...fixture.payload,
      replied_to_id: 'outbound-msg-uuid-42',
      from_lid: '551199887766@lid',
    },
  };
  const norm1 = normalizeGowaWebhook(quotedEvent, true);
  assert.equal(norm1.kind, 'message');
  assert.equal(norm1.body.quoted_message_id, 'outbound-msg-uuid-42');
  assert.equal(norm1.body.sender_lid, '551199887766@lid');

  const stanzaEvent = {
    ...fixture,
    payload: {
      ...fixture.payload,
      context: { stanza_id: 'stanza-msg-99' },
    },
  };
  const norm2 = normalizeGowaWebhook(stanzaEvent, true);
  assert.equal(norm2.kind, 'message');
  assert.equal(norm2.body.quoted_message_id, 'stanza-msg-99');

  const http = workflow.nodes[1].parameters;
  assert.deepEqual(
    JSON.parse(evaluate(http.jsonBody, { body: norm1.body, headers: {} })),
    norm1.body
  );
});
