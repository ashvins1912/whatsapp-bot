import test from 'node:test';
import assert from 'node:assert/strict';
import { presentWhatsAppReply,resolveReplyChoice,whatsappPlainLinks } from './services/replyPresentation';
import { auditAndPolishResponse } from '../src/lib/affectiveEngine';
import { sendGowaPresentedReply } from './gowaClient';
import type { KeywordRule } from '../src/lib/quotaRules';
const rules:KeywordRule[]=[{id:'p',trigger:'Price',reply:'Price details',matchType:'exact'},
  {id:'s',trigger:'Support',reply:'Contact support',matchType:'contains'}];
const scope={device:'fixture-a',sender:'15550000002',key:'test-only-key'};
test('reply sends one native payload with safe signed choices, visible keyword fallback and full configured URL',()=>{
  const text='Visit [checkout](https://example.invalid/pay?id=abc&currency=INR)';
  const r=presentWhatsAppReply({text,rules,scope,enabled:true,native:true,businessPhone:'919999999999'});
  assert.match(r.body,/Visit checkout: https:\/\/example.invalid\/pay\?id=abc&currency=INR/);
  assert.match(r.body,/https:\/\/wa.me\/919999999999\?text=Price/);
  const button=r.buttons[0];
  assert.equal(button.name,'quick_reply');
  if(button.name!=='quick_reply')assert.fail('missing button');
  assert.equal(resolveReplyChoice(rules,scope,button.params.id)?.id,'p');
  for(const testScope of [{...scope,device:'other'},{...scope,sender:'other'},{...scope,key:'wrong'}])
    assert.equal(resolveReplyChoice(rules,testScope,button.params.id),undefined);
  assert.equal(resolveReplyChoice([{...rules[0],reply:'edited'}],scope,button.params.id),undefined);
  assert.deepEqual(r.buttons.at(-1),{name:'cta_url',params:{display_text:'Open link',url:'https://example.invalid/pay?id=abc&currency=INR'}});
  const off=presentWhatsAppReply({text,rules,scope,enabled:false,native:true});
  assert.equal(off.body,whatsappPlainLinks(text));assert.equal(off.buttons.length,0);
  const self=presentWhatsAppReply({text,rules,scope,enabled:true,native:false});
  assert.equal(self.buttons.length,0);assert.match(self.body,/Reply with a keyword/);
  const tooLarge=presentWhatsAppReply({text:'क'.repeat(1700),rules,scope,enabled:true,native:true});
  assert.equal(tooLarge.buttons.length,0);assert.ok(tooLarge.body.startsWith('क'.repeat(1700)));
});
test('long configured link remains complete through QA formatting',()=>{
  const url='https://example.invalid/checkout?token='+('a'.repeat(120));
  const draft='a'.repeat(620)+' '+url;
  const result=auditAndPolishResponse({draftReply:draft,emotion:'neutral',strategy:'warm_assist',targetLang:'en',hasInteractiveButtons:true});
  assert.ok(result.replyText.endsWith(url));
});
test('native validation rejection falls back to plain text only; timeout or missing ack never triggers another send',async()=>{
  const menu={body:'Open https://example.invalid and reply Price',buttons:[{name:'quick_reply',params:{display_text:'Price',id:'id'}}]};
  for(const mode of ['validation','timeout','no-ack','success']){
    const calls:string[]=[];
    const fetchImpl:typeof fetch=async(input,init)=>{
      const path=new URL(String(input)).pathname;calls.push(path);
      assert.equal(new Headers(init?.headers).get('Idempotency-Key'),'fixture-key');
      if(path==='/send/interactive'){
        if(mode==='validation')return Response.json({code:'VALIDATION_ERROR',message:'Invalid button'},{status:400});
        if(mode==='timeout')throw Error('timeout');
        if(mode==='no-ack')return Response.json({code:'SUCCESS',results:{}});
      }
      return Response.json({code:'SUCCESS',results:{message_id:'provider-id'}});
    };
    const operation=()=>sendGowaPresentedReply({baseUrl:'https://gowa.invalid',fetchImpl},'slot','15550000002',menu,'fixture-key');
    if(mode==='timeout'||mode==='no-ack')await assert.rejects(operation());
    else await operation();
    assert.deepEqual(calls,mode==='validation'?['/send/interactive','/send/message']:['/send/interactive']);
  }
});
