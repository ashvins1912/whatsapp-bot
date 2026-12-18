import { randomBytes } from 'node:crypto';
import {
  claimInboundDelivery,
  consumeMessageQuota,
  findChannelWithSecretsBySlug,
  getPaymentProfile,
  listCustomerFollowups,
  menuAvailability,
  prepareInboundSend,
  resolveMenuDigit,
  transitionInboundDelivery,
  updateCustomerFollowupStatus,
  type InboundJobPayload,
  type MenuSession,
} from '../db';
import {
  operationSelectionId,
  presentWhatsAppReply,
  resolveButtonOperation,
  resolveReplyChoice,
  stripLinksFromMessageText,
  type QuickReplyButton,
} from './replyPresentation';
import { formatPaymentInstructionsText } from '../../src/lib/commerceFollowup';
import { matchKeywordIntelligent } from '../../src/lib/intelligentMatcher';
import { effectiveVoiceMode, voiceMenu, numberedMenu, keyboardGuidance } from './voiceMenu';
import { INTERNAL_N8N_SECRET } from '../runtime';
import { executeChannelReply } from './replies';
import { recognizeVoice, voiceGrammar } from '../voiceReply.mjs';
import { deliveryKey, gowaSendMessageId } from '../gowaWebhook.mjs';
import { sendGowaPresentedReply, fetchGowaVoiceAudio } from '../gowaClient';
import { GOWA_BASE_URL, VOICE_ENABLED, VOICE_URL, VOICE_INTERNAL_SECRET, getGowaContext } from '../runtime';
import { type SupportedCurrencyCode } from '../../src/lib/geoCurrency';
import { traced, trackedFetch } from '../telemetry';

function reply(status:number,body:{sent?:boolean;allowed?:boolean;deduplicated?:boolean;reason?:string;error?:string;state?:string}) {return {status,body};}
export async function processInbound(payload:InboundJobPayload) {
  const {device,id,sender,message,audioPath,selectionId,audioOnly,selfKeyword}=payload;
  const voice=audioPath!==undefined || audioOnly===true;
  if(!GOWA_BASE_URL)return reply(503,{error:'GOWA unavailable'});
  return traced('inbound_process',async()=>{
    let state = 'PROCESSING';
    let claimed = false;
    try {
      const channel = await findChannelWithSecretsBySlug(device);
      if (!channel || channel.device.channel_type !== 'WHATSAPP_GOWA') return reply(404,{error:'Unknown WhatsApp device'});
      const prior = await claimInboundDelivery(device,id,sender,voice ? JSON.stringify({audio_path:audioPath,audio_only:audioOnly}) : selectionId || message);
      if (prior !== 'CLAIMED') {
        if (prior === 'SENT' || prior === 'SKIPPED') return reply(200,{deduplicated:true,sent:prior === 'SENT'});
        return reply(409,{error:'Delivery requires reconciliation',state:prior});
      }
      claimed = true;
      // Voice must never invoke AI or other inferred-intent actions.
      const mode=effectiveVoiceMode(channel.secrets.voice_mode,VOICE_ENABLED);
      const menu=(voice||selectionId) && (mode==='buttons'||mode==='list')
        ? voiceMenu(channel.device.keyword_rules,mode,device,sender,INTERNAL_N8N_SECRET) : null;
      const skip=(reason:string)=>({allowed:false as const,reason,deduplicated:false,reply_text:''});
      let session:MenuSession|undefined;
      const scope={device,sender,key:INTERNAL_N8N_SECRET};
      const selfMatch=selfKeyword?matchKeywordIntelligent(message,channel.device.keyword_rules).rule:null;
      const interactiveEnabled=channel.secrets.interactive_buttons!==false;
      const businessPhone=channel.device.connection_status==='CONNECTED'?channel.device.phone_number||undefined:undefined;
      const digit=!selfKeyword && mode==='numbered' && /^[0-9]$/.test(message)
        ? await resolveMenuDigit(channel.device,sender,message) : undefined;
      let operationButtons: QuickReplyButton[] | undefined;
      const result = voice || selectionId || digit!==undefined || selfKeyword ? await (async () => {
        if(selfKeyword){
          if(!selfMatch)return skip('NO_MATCHING_RULE');
          const auth=await consumeMessageQuota(device,sender,selfMatch.trigger,deliveryKey(device,id),true,false,selfMatch);
          return {allowed:auth.allowed,reason:auth.reason||'BLOCKED',deduplicated:!!auth.deduplicated,reply_text:auth.matched_rule?.reply||''};
        }
        if(digit===null)return skip('MENU_INVALID_OR_EXPIRED');
        if(digit){
          const auth=await consumeMessageQuota(device,sender,digit.trigger,deliveryKey(device,id),true,false,digit);
          return {allowed:auth.allowed,reason:auth.reason||'BLOCKED',deduplicated:!!auth.deduplicated,reply_text:auth.matched_rule?.reply||''};
        }
        if (!channel.device.bot_active) return skip('BOT_INACTIVE');
        if (selectionId) {
          const selected=menu?.rows.find(r=>r.id===selectionId)?.rule
            || (interactiveEnabled?resolveReplyChoice(channel.device.keyword_rules,scope,selectionId):undefined);
          if(selected){
            const auth=await consumeMessageQuota(device,sender,selected.trigger,deliveryKey(device,id),true,false,selected);
            return {allowed:auth.allowed,reason:auth.reason||'BLOCKED',deduplicated:!!auth.deduplicated,reply_text:auth.matched_rule?.reply||''};
          }

          if (interactiveEnabled) {
            const recentTasks = await listCustomerFollowups(channel.device.user_id, 40).catch(() => []);
            const opMatch = resolveButtonOperation(
              scope,
              selectionId,
              recentTasks.map((t) => t.id)
            );
            if (opMatch) {
              const auth = await consumeMessageQuota(
                device,
                sender,
                opMatch.kind,
                deliveryKey(device, id),
                true,
                true
              );
              if (!auth.allowed) {
                return { allowed: false as const, reason: auth.reason || 'BLOCKED', deduplicated: !!auth.deduplicated, reply_text: '' };
              }

              if (
                opMatch.kind === 'pay_upi' ||
                opMatch.kind === 'pay_qr' ||
                opMatch.kind === 'pay_bank' ||
                opMatch.kind === 'pay_cod'
              ) {
                const payProfile = await getPaymentProfile(channel.device.user_id);
                const focusMode =
                  opMatch.kind === 'pay_upi'
                    ? 'upi'
                    : opMatch.kind === 'pay_qr'
                      ? 'qr_code'
                      : opMatch.kind === 'pay_bank'
                        ? 'bank_transfer'
                        : 'cod';
                const details = formatPaymentInstructionsText(payProfile, {
                  focusMode,
                  omitLinksInText: true,
                });
                operationButtons = [
                  {
                    name: 'quick_reply',
                    params: {
                      display_text: 'Payment Done',
                      id: operationSelectionId(scope, { kind: 'followup_paid', taskId: opMatch.taskId }),
                    },
                  },
                  {
                    name: 'quick_reply',
                    params: {
                      display_text: 'Need Help',
                      id: operationSelectionId(scope, { kind: 'followup_need_help', taskId: opMatch.taskId }),
                    },
                  },
                ];
                return {
                  allowed: true,
                  reason: 'BUTTON_OPERATION',
                  deduplicated: !!auth.deduplicated,
                  reply_text: details,
                };
              }

              if (opMatch.kind === 'followup_paid') {
                if (opMatch.taskId) {
                  await updateCustomerFollowupStatus(channel.device.user_id, opMatch.taskId, {
                    status: 'PAID',
                    customer_feedback: 'Customer tapped Payment Done button',
                  }).catch(() => {});
                }
                return {
                  allowed: true,
                  reason: 'BUTTON_OPERATION',
                  deduplicated: !!auth.deduplicated,
                  reply_text: 'Thank you! We have noted your payment confirmation and our team will verify it shortly.',
                };
              }

              if (opMatch.kind === 'followup_confirm_ok') {
                if (opMatch.taskId) {
                  await updateCustomerFollowupStatus(channel.device.user_id, opMatch.taskId, {
                    status: 'COMPLETED',
                    customer_feedback: 'Customer tapped Confirmed / All Good button',
                  }).catch(() => {});
                }
                return {
                  allowed: true,
                  reason: 'BUTTON_OPERATION',
                  deduplicated: !!auth.deduplicated,
                  reply_text: 'Glad to hear everything arrived smoothly! Tap below anytime if you need anything else.',
                };
              }

              if (opMatch.kind === 'followup_need_help') {
                if (opMatch.taskId) {
                  await updateCustomerFollowupStatus(channel.device.user_id, opMatch.taskId, {
                    status: 'REPLIED',
                    customer_feedback: 'Customer tapped Need Help button',
                  }).catch(() => {});
                }
                return {
                  allowed: true,
                  reason: 'BUTTON_OPERATION',
                  deduplicated: !!auth.deduplicated,
                  reply_text: 'No problem — a team specialist has been notified and will assist you right away. Tell us briefly what you need!',
                };
              }
            }
          }

          return skip('MENU_SELECTION_INVALID');
        }
        if(mode==='keyboard'){
          const prompt=keyboardGuidance(channel.device.keyword_rules);
          if(!prompt)return skip('MENU_NO_RULES');
          // One normal outbound message; use the atomic quota gate and durable delivery ledger.
          // No numbered session, external speech provider, media request or text-engine invocation.
          const auth=await consumeMessageQuota(device,sender,'',deliveryKey(device,id),true,true);
          return {allowed:auth.allowed,reason:auth.reason||'BLOCKED',deduplicated:!!auth.deduplicated,reply_text:prompt};
        }
        if(mode==='numbered'){
          const blocked=await menuAvailability(channel.device.id,sender);
          if(blocked)return skip(blocked);
          const numbered=numberedMenu(channel.device.keyword_rules);
          if(!numbered)return skip('MENU_NO_RULES');
          session={deviceId:channel.device.id,rules:numbered.offered};
          return {allowed:true,reason:'MENU',deduplicated:false,reply_text:numbered.body};
        }
        if(mode==='buttons'||mode==='list'){
          if(!menu)return skip('MENU_NO_RULES');
          const auth=await consumeMessageQuota(device,sender,'',deliveryKey(device,id),true,true);
          return {allowed:auth.allowed,reason:auth.reason||'BLOCKED',deduplicated:!!auth.deduplicated,reply_text:menu.body};
        }
        if(mode==='off')return skip('VOICE_DISABLED');
        if(!audioPath)return skip('VOICE_MEDIA_UNAVAILABLE');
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
      const presentation=voice && menu
        ? {body:menu.body,buttons:menu.buttons}
        : operationButtons && interactiveEnabled
          ? {body:stripLinksFromMessageText(result.reply_text),buttons:operationButtons}
          : !voice && digit===undefined
            ? presentWhatsAppReply({text:result.reply_text,rules:channel.device.keyword_rules,
                options:'interactive_options' in result?result.interactive_options:undefined,scope,
                enabled:interactiveEnabled,native:!selfKeyword,businessPhone})
            : {body:stripLinksFromMessageText(result.reply_text),buttons:[]};
      await prepareInboundSend(device,id,presentation.body);
      state = 'SENDING';
      const sent=await traced(presentation.buttons.length?'gowa_menu':'gowa_send',
        ()=>sendGowaPresentedReply(getGowaContext(),device,sender,presentation,deliveryKey(device,id)));
      await transitionInboundDelivery(device,id,state,'SENT',gowaSendMessageId(sent),sender,undefined,session);
      return reply(200,{allowed:true,sent:true});
    } catch {
      if (claimed) await transitionInboundDelivery(device,id,state,'REVIEW',undefined,undefined,'DELIVERY_UNCONFIRMED').catch(() => {});
      return reply(502,{error:'Inbound processing or delivery requires reconciliation'});
    }
  });
}
