import { createHmac } from 'node:crypto';
import type { KeywordRule } from '../../src/lib/quotaRules';
import type { InteractiveReplyOption } from '../../src/lib/affectiveEngine';
import { keywordChatLink } from '../../src/lib/whatsappLinks';
import { matchKeywordIntelligent } from '../../src/lib/intelligentMatcher';

type NativeButton={name:'quick_reply';params:{display_text:string;id:string}}
  |{name:'cta_url';params:{display_text:string;url:string}};
type Scope={device:string;sender:string;key:string};

const pickable=(rules:KeywordRule[])=>rules.filter(r=>r.trigger.trim() && r.reply.trim());
const selectionId=(scope:Scope,rule:KeywordRule)=>'rw1_'+createHmac('sha256',scope.key)
  .update(JSON.stringify(['text-reply-v1',scope.device,scope.sender,rule.id,rule.trigger,rule.reply,rule.matchType]))
  .digest('base64url').slice(0,24);

export function resolveReplyChoice(rules:KeywordRule[],scope:Scope,id:string) {
  return pickable(rules).find(r=>selectionId(scope,r)===id);
}

// WhatsApp does not implement Markdown hyperlink syntax. Preserve the full
// explicit URL in its own text. Never invent a link or interpret non-HTTP URLs.
export function whatsappPlainLinks(text:string) {
  return text.replace(/\[([^\]\r\n]+)\]\((https?:\/\/[^\s)]+)\)/gi,'$1: $2');
}
function explicitUrl(text:string):string|undefined {
  for(const match of text.matchAll(/https?:\/\/[^\s<>"\x27]+/gi)){
    const candidate=match[0].replace(/[.,;!?]+$/,'');
    try{
      const url=new URL(candidate);
      if(['http:','https:'].includes(url.protocol)&&url.hostname&&!url.username&&!url.password)return candidate;
    }catch{}
  }
}
export function presentWhatsAppReply(params:{
  text:string;rules:KeywordRule[];options?:InteractiveReplyOption[];
  scope:Scope;enabled:boolean;native:boolean;businessPhone?:string;choices?:boolean;
}) {
  const text=whatsappPlainLinks(params.text);
  if(!params.enabled)return {body:text,buttons:[] as NativeButton[]};
  const url=explicitUrl(text);
  const maxChoices=url?2:3;
  const available=pickable(params.rules);
  // Generated options are hints, not executable commands. Expose actual
  // configured triggers and bind each action to its exact current saved rule.
  const preferred=(params.options||[]).map(o=>matchKeywordIntelligent(o.payload,available).rule)
    .filter((r):r is KeywordRule=>!!r);
  const seen=new Set<string>();
  const chosen=params.choices===false?[]:[...preferred,...available].filter(r=>{
    const k=r.trigger.normalize('NFKC').trim().toLowerCase();
    if(seen.has(k))return false;
    seen.add(k);return true;
  }).slice(0,maxChoices);
  const lines=chosen.map(r=>{
    const label=r.trigger.replace(/[\r\n\t]+/g,' ').trim();
    const link=keywordChatLink(params.businessPhone,r.trigger);
    return '• '+label+(link?'\n'+link:'');
  });
  const body=lines.length?[text,'Reply with a keyword (or tap a link and send):',...lines].join('\n\n'):text;
  const buttons:NativeButton[]=chosen.map(r=>({name:'quick_reply',params:{
    display_text:Array.from(r.trigger.replace(/[\r\n\t]+/g,' ').trim()).slice(0,20).join(''),
    id:selectionId(params.scope,r)
  }}));
  if(url)buttons.push({name:'cta_url',params:{display_text:'Open link',url}});
  // The pinned GOWA native-flow API limits body to 4096 UTF-8 bytes. A plain
  // text reply remains useful on self chats and for oversized/unsupported menus.
  return {body,buttons:params.native && Buffer.byteLength(body,'utf8')<=4096?buttons:[]};
}
