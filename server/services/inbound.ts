import { executeChannelReply } from './replies';
import { recognizeVoice, voiceGrammar } from '../voiceReply.mjs';
import { deliveryKey, gowaSendMessageId } from '../gowaWebhook.mjs';
import { claimInboundDelivery, transitionInboundDelivery, prepareInboundSend, consumeMessageQuota, findChannelWithSecretsBySlug, type InboundJobPayload } from '../db';
import { sendGowaTextMessage, fetchGowaVoiceAudio } from '../gowaClient';
import { GOWA_BASE_URL, VOICE_ENABLED, VOICE_URL, VOICE_INTERNAL_SECRET, getGowaContext } from '../runtime';
import { type SupportedCurrencyCode } from '../../src/lib/geoCurrency';
import { traced, trackedFetch } from '../telemetry';

function reply(status:number,body:{sent?:boolean;allowed?:boolean;deduplicated?:boolean;reason?:string;error?:string;state?:string}) {return {status,body};}
export async function processInbound(payload:InboundJobPayload) {
  const {device,id,sender,message,audioPath}=payload;
  const voice=audioPath!==undefined;
  if(!GOWA_BASE_URL)return reply(503,{error:'GOWA unavailable'});
  return traced('inbound_process',async()=>{
    let state = 'PROCESSING';
    let claimed = false;
    try {
      const channel = await findChannelWithSecretsBySlug(device);
      if (!channel || channel.device.channel_type !== 'WHATSAPP_GOWA') return reply(404,{error:'Unknown WhatsApp device'});
      const prior = await claimInboundDelivery(device,id,sender,voice ? JSON.stringify({audio_path:audioPath}) : message);
      if (prior !== 'CLAIMED') {
        if (prior === 'SENT' || prior === 'SKIPPED') return reply(200,{deduplicated:true,sent:prior === 'SENT'});
        return reply(409,{error:'Delivery requires reconciliation',state:prior});
      }
      claimed = true;
      // Voice must never invoke AI or other inferred-intent actions.
      const result = voice ? await (async () => {
        if (!VOICE_ENABLED) return {allowed:false as const,reason:'VOICE_DISABLED',deduplicated:false,reply_text:''};
        if (!channel.device.bot_active) return {allowed:false as const,reason:'BOT_INACTIVE',deduplicated:false,reply_text:''};
        const rules = channel.device.keyword_rules;
        const grammar = voiceGrammar(rules);
        if (!grammar.en.length && !grammar.hi.length) return {allowed:false as const,reason:'VOICE_NO_RULES',deduplicated:false,reply_text:''};
        const audio = await traced("gowa_media",()=>fetchGowaVoiceAudio(getGowaContext(),device,audioPath!));
        const selected = await recognizeVoice(VOICE_URL,VOICE_INTERNAL_SECRET,audio,rules,trackedFetch("voice_recognize"));
        if (!selected) return {allowed:false as const,reason:'VOICE_NO_MATCH',deduplicated:false,reply_text:''};
        const authorization = await consumeMessageQuota(device,sender,selected.trigger,deliveryKey(device,id),true,false,selected);
        return {allowed:authorization.allowed,reason:authorization.reason || 'BLOCKED',
          deduplicated:Boolean(authorization.deduplicated),reply_text:authorization.matched_rule?.reply || ''};
      })() : await executeChannelReply({gowaDeviceId:device,senderPhone:sender,messageText:message,idempotencyKey:deliveryKey(device,id),deferOutboundLog:true,allowDefaultReply:true,regionalCurrency:payload.currency as SupportedCurrencyCode});
      if (result.deduplicated) {
        await transitionInboundDelivery(device,id,state,'REVIEW',undefined,undefined,'PRIOR_QUOTA_CLAIM');
        return reply(409,{error:'Prior quota consumption requires reconciliation'});
      }
      if (!result.allowed || !result.reply_text) {
        const reason = result.allowed === false ? result.reason : 'NO_REPLY_GENERATED';
        await transitionInboundDelivery(device,id,state,'SKIPPED',undefined,undefined,reason);
        return reply(200,{allowed:result.allowed,sent:false,reason});
      }
      await prepareInboundSend(device,id,result.reply_text);
      state = 'SENDING';
      const sent = await traced("gowa_send",()=>sendGowaTextMessage(getGowaContext(),device,sender,result.reply_text,deliveryKey(device,id)));
      await transitionInboundDelivery(device,id,state,'SENT',gowaSendMessageId(sent),sender);
      return reply(200,{allowed:true,sent:true});
    } catch {
      if (claimed) await transitionInboundDelivery(device,id,state,'REVIEW',undefined,undefined,'DELIVERY_UNCONFIRMED').catch(() => {});
      return reply(502,{error:'Inbound processing or delivery requires reconciliation'});
    }
  });
}
