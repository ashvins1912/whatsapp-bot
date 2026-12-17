// Invoked only inside the isolated CI network; fixture URLs and keys are not production credentials.
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
const api='http://127.0.0.1:3000';
const webhook=api+'/api/webhooks/gowa/inbound';
const workflow='http://n8n:5678/webhook/relaywa-managed-gowa-inbound';
const secret='fixture-gowa-signing-secret-no-production';
const payload=(id,phone='15550000002',body='PRICIGN')=>({event:'message',device_id:'fixture-device',
  payload:{id,chat_id:phone.includes('@')?phone:phone+'@s.whatsapp.net',from:phone.includes('@')?phone:phone+'@s.whatsapp.net',is_from_me:false,body}});
const post=(url,body,headers={})=>fetch(url,{method:'POST',headers:{'content-type':'application/json',...headers},body:typeof body==='string'?body:JSON.stringify(body),signal:AbortSignal.timeout(40000)});
function signed(event,age=0) {
  const raw=JSON.stringify(event), ts=String(Math.floor(Date.now()/1000)-age);
  return post(webhook,raw,{'x-webhook-timestamp':ts,
    'x-hub-signature-256':'sha256='+createHmac('sha256',secret).update(raw).digest('hex'),
    'x-webhook-signature-256':'sha256='+createHmac('sha256',secret).update(ts+'.'+raw).digest('hex')});
}
const normalized={gowa_device_id:'fixture-device',sender_phone:'15550000002',message_text:'Hello',message_id:'unauthorized'};
assert.equal((await post(webhook,payload('unsigned'))).status,401);
assert.equal((await signed(payload('stale'),301)).status,401);
assert.equal((await post(api+'/api/internal/n8n/process-and-send',normalized)).status,401);
assert.ok(!(await post(workflow,normalized)).ok,'direct n8n cannot bypass backend authentication');
const group=payload('group');group.payload.chat_id='123@g.us';
assert.deepEqual(await (await signed(group)).json(),{ignored:true});
const own=payload('own');own.payload.is_from_me=true;
assert.deepEqual(await (await signed(own)).json(),{ignored:true});
const unknown=payload('unknown');unknown.device_id='unknown-device';
assert.equal((await signed(unknown)).status,502);
const first=await signed(payload('id-1'));
assert.equal(first.status,200);
assert.deepEqual(await first.json(),{sent:true,deduplicated:false});
const repeated=await signed(payload('id-1'));
assert.equal(repeated.status,200);
assert.deepEqual(await repeated.json(),{sent:true,deduplicated:true});
assert.equal((await signed(payload('id-2','15550000003'))).status,502);
assert.equal((await signed(payload('id-2','15550000003'))).status,502);
const fallback=await signed(payload('id-3','15550000002','unmatched zebra'));
assert.equal(fallback.status,200);
assert.deepEqual(await fallback.json(),{sent:true,deduplicated:false});
const lid=await signed(payload('id-4','123456789012345@lid','pRiCiNg'));
assert.equal(lid.status,200);
assert.deepEqual(await lid.json(),{sent:true,deduplicated:false});
const inactive=payload('id-5');inactive.device_id='fixture-off';
assert.deepEqual(await (await signed(inactive)).json(),{sent:false,deduplicated:false,reason:'BOT_INACTIVE'});
const limited=payload('id-6');limited.device_id='fixture-limit';
assert.deepEqual(await (await signed(limited)).json(),{sent:false,deduplicated:false,reason:'QUOTA_EXCEEDED'});
const voice=(id,path)=>{
  const event=payload(id);
  delete event.payload.body;
  event.payload.audio='statics/media/'+path+'.ogg';
  return event;
};
assert.deepEqual(await (await signed(voice('id-7','pricing'))).json(),{sent:true,deduplicated:false});
assert.deepEqual(await (await signed(voice('id-7','pricing'))).json(),{sent:true,deduplicated:true});
assert.deepEqual(await (await signed(voice('id-8','silence'))).json(),{sent:false,deduplicated:false,reason:'VOICE_NO_MATCH'});
assert.equal((await signed(voice('id-9','missing'))).status,502);
assert.equal((await signed(voice('id-9','missing'))).status,502);
const mixed=voice('id-mixed','kimat');
assert.deepEqual(await (await signed(mixed)).json(),{sent:true,deduplicated:false});
assert.deepEqual(await (await signed(mixed)).json(),{sent:true,deduplicated:true});
const hindi=voice('id-hindi','kimat');
hindi.device_id='fixture-voice-hi';
assert.deepEqual(await (await signed(hindi)).json(),{sent:true,deduplicated:false});
assert.deepEqual(await (await signed(hindi)).json(),{sent:true,deduplicated:true});
assert.deepEqual(await (await fetch('http://mock-gowa:3000/counts')).json(),{requests:7,accepted:6,keyword:2,fallback:1,lid:1,voiceHi:1,voiceMixed:1});
console.log('Runtime contract passed: signed ingress, real n8n execution, real English/Hindi OGG recognition, replay, unauthorized, loop/group, false provider acknowledgement.');

// Speech service is available, but the saved device override bypasses it.
const keyboard=voice('keyboard-1','missing');
keyboard.device_id='fixture-keyboard';
assert.deepEqual(await (await signed(keyboard)).json(),{sent:true,deduplicated:false});
assert.deepEqual(await (await signed(keyboard)).json(),{sent:true,deduplicated:true});
const urlOnly=voice('keyboard-2','unused');
urlOnly.device_id='fixture-keyboard';
urlOnly.payload.audio={url:'https://example.invalid/private-note'};
assert.deepEqual(await (await signed(urlOnly)).json(),{sent:true,deduplicated:false});
const typed=payload('keyboard-3','15550000002','PRICIGN');
typed.device_id='fixture-keyboard';
assert.deepEqual(await (await signed(typed)).json(),{sent:true,deduplicated:false});
assert.deepEqual(await (await fetch('http://mock-gowa:3000/counts')).json(),{requests:10,accepted:9,keyword:3,fallback:3,lid:1,voiceHi:1,voiceMixed:1});
console.log('Keyboard guidance passed through real n8n: missing media, URL-only audio, duplicate and fuzzy text reply.');

const ownerJid='919999999999@s.whatsapp.net';
const ownerEvent=payload('owner-fixture', '919999999999','remind +15550000002');
ownerEvent.device_id='fixture-keyboard'; ownerEvent.device_jid=ownerJid; ownerEvent.payload.is_from_me=true;
const echo={...ownerEvent,payload:{...ownerEvent.payload,id:'owner-echo',source:'api'}};
assert.deepEqual(await (await signed(echo)).json(),{ignored:true});
assert.deepEqual(await (await signed(ownerEvent)).json(),{handled:true,sent:true,deduplicated:false,reason:'OWNER_CUSTOMER_SENT'});
assert.deepEqual(await (await signed(ownerEvent)).json(),{handled:true,sent:false,deduplicated:true,reason:'OWNER_COMMAND_ALREADY_CLAIMED'});
console.log('Owner command passed through real n8n, with API echo and replay rejected.');

// Real n8n forwards the signed self-keyword route and selected native IDs.
const selfKeyword={...ownerEvent,payload:{...ownerEvent.payload,id:'self-keyword',body:'PRICIGN'}};
assert.deepEqual(await (await signed(selfKeyword)).json(),{handled:true,sent:true,deduplicated:false,reason:'SELF_KEYWORD_SENT'});
assert.deepEqual(await (await signed(selfKeyword)).json(),{handled:true,sent:true,deduplicated:true,reason:'SELF_KEYWORD_SENT'});
const rich=payload('rich-text');rich.device_id='fixture-interactive';
assert.deepEqual(await (await signed(rich)).json(),{sent:true,deduplicated:false});
const menu=await (await fetch('http://mock-gowa:3000/last-menu')).json();
const support=menu.buttons.find(b=>b.params.display_text==='support');
const tapped=payload('rich-tap');tapped.device_id='fixture-interactive';
tapped.payload.body='untrusted title';tapped.payload.interactive_reply={kind:'native_flow',response_json:JSON.stringify({id:support.params.id})};
assert.deepEqual(await (await signed(tapped)).json(),{sent:true,deduplicated:false});
assert.deepEqual(await (await signed(tapped)).json(),{sent:true,deduplicated:true});
console.log('Real n8n self keyword + native quick reply + CTA URL + signed selection passed.');
