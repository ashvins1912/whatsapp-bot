/** Disposable PostgreSQL and real compiled API; local mock transport only.
 * Refuses pre-existing application databases. Requires explicit opt-in.
 */
import assert from 'node:assert/strict';
import pg from 'pg';
import {spawn, type ChildProcess} from 'node:child_process';
import {createServer,type Server} from 'node:http';
import {createHmac} from 'node:crypto';
import {once} from 'node:events';

const database=process.env.ARCHITECTURE_TEST_DATABASE_URL;
if(process.env.RELAYWA_ARCHITECTURE_TEST!=='1'||!database) throw Error('Explicit disposable database opt-in required');
const url=new URL(database);
if(!['localhost','127.0.0.1'].includes(url.hostname)) throw Error('Local disposable PostgreSQL required');
const pool=new pg.Pool({connectionString:database});
let api:ChildProcess|undefined;
const listeners:Server[]=[];
const key='fixture-encryption-key-32-characters';
const secret='fixture-internal-secret-not-production';
const signing='fixture-webhook-signing-not-production';
const env={...process.env, NODE_ENV:'production',DATABASE_URL:database,DATABASE_SSL:'false',
  JWT_SECRET:'fixture-jwt-not-production-123456789',DATA_ENCRYPTION_KEY:key,INTERNAL_N8N_SECRET:secret,
  ADMIN_BOOTSTRAP_PASSCODE:'fixture-admin-only', CORS_ALLOWED_ORIGINS:'https://fixture.invalid',
  WHATSAPP_WEBHOOK_SECRET:signing, GOWA_BASIC_AUTH:'fixture:fixture', GOWA_PRIVATE_HOST:'127.0.0.1',
  GOWA_TLS_REQUIRED:'false',GOWA_TLS_PINS:'',VOICE_ENABLED:'false',OWNER_COMMANDS_ENABLED:'true',SELF_KEYWORD_REPLIES_ENABLED:'true',VOICE_MIC_ORIGIN:'https://voice.example.invalid',GEMINI_API_KEY:'',
  TENANT_RLS_ENABLED:'true',TENANT_RLS_AUTO_PROVISION:'true',INBOUND_QUEUE_ENABLED:'true',
  RELAYWA_SPLIT_DEPLOYMENT:'true',METRICS_TOKEN:'fixture-metrics-token', OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:''};
const delay=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function poll<T>(fn:()=>Promise<T>,check:(v:T)=>boolean) {
  for(let i=0;i<120;i++){try{const v=await fn();if(check(v))return v;}catch{}await delay(250);}
  throw Error('Fixture timed out');
}
async function listen(server:Server){server.listen(0,'127.0.0.1');await once(server,'listening');listeners.push(server);return (server.address() as {port:number}).port;}
const port=await listen(createServer((_req,res)=>res.end()));
await new Promise<void>((resolve)=>listeners.pop()!.close(()=>resolve()));
const origin='http://127.0.0.1:'+port;
let sends=0;
const menus:any[]=[],texts:string[]=[];
const traceBatches:any[]=[];
async function start(){
 api=spawn(process.execPath,['dist-server/server.mjs'],{env:{...env,PORT:String(port)},stdio:'inherit'});
 await poll(()=>fetch(origin+'/api/health'),r=>r.ok);
}
async function stop(){
 if(api && api.exitCode===null){const exit=once(api,'exit');api.kill('SIGTERM');await exit;}
 api=undefined;
}
const post=(route:string,body:unknown,headers:Record<string,string>={})=>fetch(origin+route,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
const auth=(token:string)=>({authorization:'Bearer '+token});
async function register(name:string){
 const r=await post('/api/auth/register',{name,email:name+'@example.invalid',password:'FixtureOnly!123'});assert.equal(r.status,201);return await r.json() as any;
}
function signed(messageId:string,phone='15550000002',fields:Record<string,unknown>={},deviceJid?:string){
 const event={event:'message',device_id:'architecture-a',device_jid:deviceJid,payload:{id:messageId,chat_id:phone+'@s.whatsapp.net',from:phone+'@s.whatsapp.net',is_from_me:false,body:'PRCIE',...fields}};
 const raw=JSON.stringify(event),ts=String(Math.floor(Date.now()/1000));
 return fetch(origin+'/api/webhooks/gowa/inbound',{method:'POST',headers:{'content-type':'application/json','x-webhook-timestamp':ts,
  'x-hub-signature-256':'sha256='+createHmac('sha256',signing).update(raw).digest('hex'),
  'x-webhook-signature-256':'sha256='+createHmac('sha256',signing).update(ts+'.'+raw).digest('hex')},body:raw});
}
try{
 const existing=await pool.query("SELECT to_regclass('public.users') AS users");assert.equal(existing.rows[0].users,null,'Only a fresh database is allowed');
 const gw=await listen(createServer(async(req,res)=>{
  assert.ok(['/send/message','/send/interactive'].includes(req.url!));assert.equal(req.headers['x-device-id'],'architecture-a');
  assert.match(String(req.headers.traceparent),/^00-[a-f0-9]{32}-[a-f0-9]{16}-01$/);
  let b='';for await(const c of req)b+=c;const body=JSON.parse(b);
  if(req.url==='/send/interactive')menus.push(body);else texts.push(body.message);
  sends++;res.setHeader('content-type','application/json');
  res.end(JSON.stringify(body.phone==='15550000003'?{code:'SUCCESS',results:{}}:{code:'SUCCESS',results:{message_id:'fixture-send-'+sends}}));
 }));
 const nw=await listen(createServer(async(req,res)=>{
  assert.equal(req.url,'/webhook/relaywa-managed-gowa-inbound');
  let b='';for await(const c of req)b+=c;
  const data=JSON.parse(b);
  const reply=await post(data.owner_command?'/api/internal/n8n/owner-command':'/api/internal/n8n/process-and-send',data,{'x-internal-secret':String(req.headers['x-internal-secret']),traceparent:String(req.headers.traceparent)});
  res.writeHead(reply.status,{'content-type':'application/json'});res.end(await reply.text());
 }));
 const collector=await listen(createServer(async(req,res)=>{
  assert.equal(req.url,'/v1/traces');let b='';for await(const chunk of req)b+=chunk;
  traceBatches.push(JSON.parse(b));res.setHeader('content-type','application/json');res.end('{}');
 }));
 Object.assign(env,{OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:'http://127.0.0.1:'+collector+'/v1/traces',GOWA_BASE_URL:'http://127.0.0.1:'+gw,N8N_INBOUND_URL:'http://127.0.0.1:'+nw+'/webhook/relaywa-managed-gowa-inbound'});
 await start();
 const a=await register('fixture-a'),b=await register('fixture-b');
 const devices=await pool.query("INSERT INTO whatsapp_devices(user_id,gowa_device_id,bot_active,connection_status,keyword_rules) VALUES($1,'architecture-a',true,'CONNECTED',$3),($2,'architecture-b',true,'CONNECTED',$3) RETURNING id,user_id",[a.user.id,b.user.id,JSON.stringify([{id:'price',trigger:'price',reply:'Fixture price',matchType:'contains'}])]);
 const aid=devices.rows.find(r=>r.user_id===a.user.id).id,bid=devices.rows.find(r=>r.user_id===b.user.id).id;
 await pool.query("UPDATE whatsapp_devices SET channel_config=$1 WHERE id=$2",[JSON.stringify({interactive_buttons:false}),aid]);
 const my=await fetch(origin+'/api/devices',{headers:auth(a.token)});assert.equal(my.status,200);
 assert.equal((await my.json() as any).devices.length,1);
 assert.equal((await fetch(origin+'/api/devices/'+bid+'/inbound-deliveries',{headers:auth(a.token)})).status,404);
 assert.equal((await fetch(origin+'/api/admin/delivery-review',{headers:auth(a.token)})).status,403);
 // Direct role controls prove database enforcement even if a repository forgets its WHERE.
 const c=await pool.connect();
 try {
  await c.query('BEGIN');await c.query('SET LOCAL ROLE relaywa_tenant_scope');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM whatsapp_devices')).rows[0].n,0);
  await c.query("SELECT set_config('relaywa.tenant_id',$1,true)",[a.user.id]);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM whatsapp_devices')).rows[0].n,1);
  assert.equal((await c.query('UPDATE whatsapp_devices SET bot_active=false WHERE id=$1',[bid])).rowCount,0);
  await assert.rejects(c.query("INSERT INTO whatsapp_devices(user_id,gowa_device_id) VALUES($1,'forged')",[b.user.id]),/row-level security/);
 }finally{await c.query('ROLLBACK');c.release();}
 await assert.rejects(pool.query("INSERT INTO message_logs(user_id,device_id,recipient_phone,direction,status) VALUES($1,$2,'fixture','OUTBOUND','SENT')",[a.user.id,bid]),/foreign key/);
 // Signed ingress through mock n8n and actual API. Duplicate requests may be
 // queued or already confirmed but must never produce a second send.
 const results=await Promise.all([signed('architecture-1'),signed('architecture-1')]);
 assert.ok(results.some(r=>r.status===202));
 for(const r of results)assert.ok(r.ok);
 const state=async(id:string)=>(await pool.query("SELECT state FROM inbound_jobs WHERE device_id='architecture-a' AND message_id=$1",[id])).rows[0]?.state;
 await poll(()=>state('architecture-1'),x=>x==='SENT');assert.equal(sends,1);
 const history=async(token:string)=>{
   const response=await fetch(origin+'/api/logs',{headers:auth(token)});
   assert.equal(response.status,200);assert.match(response.headers.get('cache-control')||'',/no-store/);
   return (await response.json() as any).logs;
 };
 const firstLog=(await history(a.token))[0];assert.equal(firstLog.message_preview,texts.at(-1));assert.equal(firstLog.status,'SENT');
 assert.deepEqual(await history(b.token),[]);
 const stored=(await pool.query('SELECT message_preview FROM message_logs WHERE id=$1',[firstLog.id])).rows[0].message_preview;
 assert.match(stored,/^enc:v1:/);assert.doesNotMatch(stored,/Fixture price/);
 // Historical blank preview from the exact acknowledged ledger transaction.
 await pool.query("UPDATE message_logs SET message_preview='' WHERE id=$1",[firstLog.id]);
 assert.equal((await history(a.token))[0].message_preview,texts.at(-1));
 assert.deepEqual(await history(b.token),[]);

 assert.equal((await signed('architecture-2','15550000003')).status,202);
 await poll(()=>state('architecture-2'),x=>x==='REVIEW');assert.equal(sends,2);
 assert.equal((await signed('architecture-2','15550000003')).status,502);
 const diag=await fetch(origin+'/api/devices/'+aid+'/inbound-deliveries',{headers:auth(a.token)});
 assert.equal(diag.status,200);assert.equal((await diag.json() as any).jobs.length,2);
 assert.equal((await fetch(origin+'/api/metrics')).status,401);
 const metrics=await fetch(origin+'/api/metrics',{headers:auth('fixture-metrics-token')});assert.equal(metrics.status,200);
 const txt=await metrics.text();assert.match(txt,/relaywa_queue_jobs\{state="SENT"\} 1/);assert.doesNotMatch(txt,/fixture-metrics-token|15550000002|architecture-a/);
 await poll(async()=>traceBatches.flatMap(b=>b.resourceSpans.flatMap((r:any)=>r.scopeSpans.flatMap((s:any)=>s.spans))),spans=>spans.some((s:any)=>s.name==='queue_job')&&spans.some((s:any)=>s.name==='gowa_http')&&spans.some((s:any)=>s.name==='n8n_dispatch'));
 const exported=JSON.stringify(traceBatches);
 assert.doesNotMatch(exported,/fixture-internal-secret|fixture-metrics-token|15550000002|architecture-a|Fixture price/);
 // Stop API; persist encrypted pending job and stale claimed item, then restart.
 await stop();
 process.env.DATA_ENCRYPTION_KEY=key;
 const {encryptField,getFieldEncryptionKey}=await import('../../server/crypto');
 const payload={device:'architecture-a',id:'architecture-restart',sender:'15550000002',message:'PRICE',currency:'USD'};
 const encrypted=encryptField(JSON.stringify(payload),getFieldEncryptionKey(key));
 await pool.query("INSERT INTO inbound_jobs(device_id,message_id,payload_enc) VALUES('architecture-a','architecture-restart',$1)",[encrypted]);
 await pool.query("INSERT INTO inbound_jobs(device_id,message_id,payload_enc,state,updated_at) VALUES('architecture-a','architecture-stale','enc:v1:invalid','RUNNING',now()-interval '20 minutes')");
 await start();
 await poll(()=>state('architecture-restart'),x=>x==='SENT');
 await poll(()=>state('architecture-stale'),x=>x==='REVIEW');
 assert.equal(sends,3);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM message_logs WHERE status='SENT'")).rows[0].n,2);
 assert.equal((await pool.query('SELECT messages_used_this_cycle AS n FROM subscriptions WHERE user_id=$1',[a.user.id])).rows[0].n,3);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM inbound_jobs WHERE payload_enc<>''")).rows[0].n,0);
 const mode=(voice_mode:string)=>fetch(origin+'/api/devices/'+aid+'/config',{method:'PATCH',headers:{...auth(a.token),'content-type':'application/json'},body:JSON.stringify({channel_credentials:{voice_mode}})});
 assert.equal((await mode('vosk')).status,400);
 assert.equal((await mode('buttons')).status,200);
 const note={body:undefined,audio:{url:'https://example.invalid/private-audio'}};
 assert.equal((await signed('menu-1',undefined,note)).status,202);
 await poll(()=>state('menu-1'),x=>x==='SENT');
 assert.equal(menus.length,1);
 const btn=menus[0].buttons[0];assert.equal(btn.name,'quick_reply');
 assert.equal(btn.params.display_text,'Price / कीमत');
 const tap={selection:{kind:'interactive',selected_id:btn.params.id},body:'untrusted display text'};
 await signed('menu-2',undefined,tap);
 await poll(()=>state('menu-2'),x=>x==='SENT');
 assert.equal(texts.at(-1),'Fixture price');
 await signed('menu-2',undefined,tap);
 await signed('menu-3','15550000009',tap);
 await poll(()=>state('menu-3'),x=>x==='SKIPPED');
 assert.equal((await mode('list')).status,200);
 await signed('menu-4',undefined,{body:undefined,audio:'statics/media/ignored.ogg'});
 await poll(()=>state('menu-4'),x=>x==='SENT');
 const list=menus[1].buttons[0];assert.equal(list.name,'single_select');
 await signed('menu-5',undefined,{body:undefined,selection:{kind:'list',selected_id:list.params.sections[0].rows[0].id}});
 await poll(()=>state('menu-5'),x=>x==='SENT');assert.equal(texts.at(-1),'Fixture price');
 assert.equal((await mode('off')).status,200);
 await signed('menu-6',undefined,note);await poll(()=>state('menu-6'),x=>x==='SKIPPED');
 assert.equal(sends,7);
 assert.equal((await pool.query('SELECT messages_used_this_cycle AS n FROM subscriptions WHERE user_id=$1',[a.user.id])).rows[0].n,7);
 await pool.query("UPDATE whatsapp_devices SET phone_number='+919999999999' WHERE id=$1",[aid]);
 const setMenu=await fetch(origin+'/api/devices/'+aid+'/config',{method:'PATCH',headers:{...auth(a.token),'content-type':'application/json'},body:JSON.stringify({channel_credentials:{voice_mode:'numbered',web_mic:true}})});
 assert.equal(setMenu.status,200);
 await signed('numbered',undefined,note);await poll(()=>state('numbered'),x=>x==='SENT');
 const prompt=texts.at(-1)!;
 assert.match(prompt,/1\. price/);
 const path=new URL(prompt.split('\n').at(-1)!).pathname;
 const page=await fetch(origin+path+'?phone=123456789');
 assert.equal(page.status,200);assert.match(page.headers.get('permissions-policy')||'',/microphone=\(self\)/);
 const html=await page.text();assert.ok(html.includes('https://wa.me/919999999999?text='));assert.ok(!html.includes('123456789'));
 assert.equal((await pool.query('SELECT messages_used_this_cycle AS n FROM subscriptions WHERE user_id=$1',[a.user.id])).rows[0].n,7);
 await stop();await start();
 await signed('invalid-digit',undefined,{body:'9'});await poll(()=>state('invalid-digit'),x=>x==='SKIPPED');
 await signed('valid-digit',undefined,{body:'1'});await poll(()=>state('valid-digit'),x=>x==='SENT');
 assert.equal(texts.at(-1),'Fixture price');
 assert.equal((await fetch(origin+path)).status,410);
 await signed('used-digit',undefined,{body:'1'});await poll(()=>state('used-digit'),x=>x==='SKIPPED');
 await pool.query("UPDATE voice_menus SET used=false, expires_at=now()-interval '1 minute'");
 await signed('expired-digit',undefined,{body:'1'});await poll(()=>state('expired-digit'),x=>x==='SKIPPED');
 assert.equal(sends,9);
 assert.equal((await pool.query('SELECT messages_used_this_cycle AS n FROM subscriptions WHERE user_id=$1',[a.user.id])).rows[0].n,8);
 // Stateless keyboard guidance uses the normal reply budget and no speech or numbered session.
 assert.equal((await mode('unknown-voice-mode')).status,400);
 assert.equal((await mode('keyboard')).status,200);
 const settings=await (await fetch(origin+'/api/devices',{headers:auth(a.token)})).json() as any;
 assert.equal(settings.devices[0].channel_summary.voice_mode,'keyboard');
 const sessionCount=async()=>Number((await pool.query('SELECT count(*) FROM voice_menus')).rows[0].count);
 const before=await sessionCount();
 await signed('keyboard-guide',undefined,note);
 await poll(()=>state('keyboard-guide'),x=>x==='SENT');
 assert.match(texts.at(-1)!,/microphone on your phone keyboard/);
 assert.match(texts.at(-1)!,/https:\/\/wa.me\/919999999999\?text=price/);
 assert.doesNotMatch(texts.at(-1)!,/private-audio|\/speak\//);
 await signed('keyboard-guide',undefined,note);
 assert.equal(sends,10);
 assert.equal(await sessionCount(),before);
 await signed('keyboard-text',undefined,{body:'PRCIE'});
 await poll(()=>state('keyboard-text'),x=>x==='SENT');
 assert.equal(texts.at(-1),'Fixture price');
 assert.equal(sends,11);
 assert.equal((await pool.query('SELECT messages_used_this_cycle AS n FROM subscriptions WHERE user_id=$1',[a.user.id])).rows[0].n,10);
 await pool.query("UPDATE subscriptions SET monthly_message_limit=messages_used_this_cycle WHERE user_id=$1",[a.user.id]);
 await signed('keyboard-limit',undefined,{body:undefined,audio:'statics/media/missing.ogg'});
 await poll(()=>state('keyboard-limit'),x=>x==='SKIPPED');
 assert.equal(sends,11);
 assert.equal(await sessionCount(),before);
 // Restore quota for synthetic owner tests, bypassing speech and regular customer workflow.
 await pool.query("UPDATE subscriptions SET monthly_message_limit=100 WHERE user_id=$1",[a.user.id]);
 const owner='919999999999@s.whatsapp.net';
 const own=(id:string,body:string,patch:Record<string,unknown>={})=>signed(id,'919999999999',{body,is_from_me:true,...patch},owner);
 assert.equal((await post('/api/internal/n8n/owner-command',{})).status,401);
 assert.deepEqual(await (await own('owner-api-echo','remind +15550000002',{source:'api'})).json(),{ignored:true});
 assert.deepEqual(await (await own('owner-group','remind +15550000002',{chat_id:'123@g.us'})).json(),{ignored:true});
 assert.deepEqual(await (await own('owner-manual','remind +15550000002')).json(),{handled:true,sent:true,deduplicated:false,reason:'OWNER_CUSTOMER_SENT'});
 assert.equal(sends,13);
 assert.deepEqual(await (await own('owner-manual','remind +15550000002')).json(),{handled:true,sent:false,deduplicated:true,reason:'OWNER_COMMAND_ALREADY_CLAIMED'});
 assert.equal(sends,13);
 const tasks=await pool.query("SELECT status,customer_contact FROM customer_followups WHERE user_id=$1",[a.user.id]);
 assert.deepEqual(tasks.rows,[{status:'SENT',customer_contact:'15550000002'}]);
 assert.deepEqual(await (await own('owner-failure','remind +15550000003')).json(),{handled:true,sent:false,deduplicated:false,reason:'OWNER_DELIVERY_UNCONFIRMED'});
 assert.equal(sends,15);
 assert.equal((await pool.query("SELECT status FROM customer_followups WHERE customer_contact='15550000003'")).rows[0].status,'SCHEDULED');
 assert.equal((await pool.query("SELECT count(*)::int n FROM message_logs WHERE status='FAILED' AND recipient_phone='15550000003'")).rows[0].n,1);
 // Exercise real self keyword routing without requiring owner commerce commands.
 await stop();env.OWNER_COMMANDS_ENABLED='false';await start();
 const oldSends=sends;
 const self=await own('self-keyword','PRCIE');
 assert.deepEqual(await self.json(),{handled:true,sent:true,deduplicated:false,reason:'SELF_KEYWORD_SENT'});
 assert.equal(sends,oldSends+1);assert.equal(texts.at(-1),'Fixture price');
 assert.deepEqual(await (await own('self-keyword','PRCIE')).json(),{handled:true,sent:true,deduplicated:true,reason:'SELF_KEYWORD_SENT'});
 assert.deepEqual(await (await own('self-echo','PRICE',{source:'api'})).json(),{ignored:true});
 assert.deepEqual(await (await own('self-unrelated','unmatched zebra')).json(),{handled:false,sent:false,deduplicated:false,reason:'NOT_A_COMMAND'});
 assert.equal(sends,oldSends+1);
 assert.equal((await history(a.token))[0].message_preview,'Fixture price');
 // Enable actual native text options and verify full URL, matching rule,
 // signed selection, provider ack history, replay and cross-sender rejection.
 const url='https://example.invalid/checkout?order=ORD12';
 const configuration=await fetch(origin+'/api/devices/'+aid+'/config',{method:'PATCH',headers:{...auth(a.token),'content-type':'application/json'},
   body:JSON.stringify({channel_credentials:{interactive_buttons:true},keyword_rules:[
     {id:'price',trigger:'price',reply:'Pricing: '+url,matchType:'contains'},
     {id:'support',trigger:'support',reply:'Support details',matchType:'exact'}]})});
 assert.equal(configuration.status,200,await configuration.clone().text());
 await signed('rich-text',undefined,{body:'PRCIE'});await poll(()=>state('rich-text'),x=>x==='SENT');
 const rich=menus.at(-1)!;assert.match(rich.body,/https:\/\/example.invalid\/checkout\?order=ORD12/);
 assert.match(rich.body,/https:\/\/wa.me\/919999999999\?text=/);
 assert.equal(rich.buttons.find((x:any)=>x.name==='cta_url')?.params.url,url);
 assert.equal((await history(a.token))[0].message_preview,rich.body);
 assert.deepEqual(await history(b.token),[]);
 const support=rich.buttons.find((x:any)=>x.params.display_text==='support');assert.ok(support);
 const selection={body:'untrusted title',interactive_reply:{kind:'native_flow',response_json:JSON.stringify({id:support.params.id})}};
 await signed('rich-forged','15550000009',selection);await poll(()=>state('rich-forged'),x=>x==='SKIPPED');
 await signed('rich-tap',undefined,selection);await poll(()=>state('rich-tap'),x=>x==='SENT');assert.equal(texts.at(-1),'Support details');
 await signed('rich-tap',undefined,selection);assert.equal(sends,oldSends+3);
 assert.equal((await history(a.token))[0].message_preview,'Support details');
 console.log('History and rich replies PASS: encrypted exact previews, legacy recovery, tenant isolation, signed self keyword, real native request, CTA, tap and duplicate suppression.');
 console.log('Owner command PASS: authenticated phone event, API echo and group suppression, durable duplicate guard, customer and owner sends, failed acknowledgement remains unsent.');
 console.log('Keyboard guidance PASS: saved mode, connected destination, audio metadata, duplicate, text matching, quota and unchanged menu sessions.');
 console.log('Numbered fallback passed: free prompt, exact choice, expiry, restart, single use and scoped mic destination.');
 console.log('Voice menu PASS: buttons, list, cross-sender rejection, duplicate tap, quota, disabled mode, no media fetch.');
 console.log('ARCHITECTURE PASS: real PostgreSQL tenant RLS, composite FK, HTTP isolation, durable queue, duplicate/restart/uncertain send, authenticated metrics and propagated trace.');
}finally{
 await stop();
 for(const s of listeners)await new Promise<void>(resolve=>s.close(()=>resolve()));
 await pool.end();
}
