import { randomBytes } from 'node:crypto';
import {
  claimInboundDelivery,
  consumeMessageQuota,
  findChannelWithSecretsBySlug,
  findMatchingCustomerFollowupByIdentifiers,
  getPaymentProfile,
  listCustomerFollowups,
  menuAvailability,
  prepareInboundSend,
  resolveMenuDigit,
  transitionInboundDelivery,
  updateCustomerFollowupOutboundMessageId,
  updateCustomerFollowupStatus,
  type InboundJobPayload,
  type MenuSession,
} from '../db';
import {
  operationSelectionId,
  presentWhatsAppReply,
  resolveButtonOperation,
  resolveQuickOptionChoice,
  resolveReplyChoice,
  stripLinksFromMessageText,
  type QuickReplyButton,
} from './replyPresentation';
import {
  detectFocusedPaymentMode,
  detectGetQrMessage,
  detectPaymentDoneMessage,
  extractMessageIdentifiers,
  formatPaymentInstructionsText,
  formatShortTaskRef,
  getEnabledPaymentModes,
} from '../../src/lib/commerceFollowup';
import { resolvePaymentQrImageDataUrl } from './paymentQr';
import { formatAmountWithCurrency } from '../../src/lib/ownerCommands';
import { matchKeywordIntelligent } from '../../src/lib/intelligentMatcher';
import { effectiveVoiceMode, voiceMenu, numberedMenu, keyboardGuidance } from './voiceMenu';
import { INTERNAL_N8N_SECRET } from '../runtime';
import { notifyOwnerSelfCustomerPaid } from '../controllers/commerce';
import {
  executeChannelReply,
  generateConversationalAssistantReply,
  getConversationMemory,
  saveConversationMemory,
} from './replies';
import {
  DEFAULT_ASSISTANT_PERSONA,
  isConversationalOverrideForRule,
  isSocialMoment,
  matchConversationalIntent,
  shouldShowConversationalQuickReplies,
} from '../../src/lib/conversationalAssistant';
import { isValidAssistantTone } from '../../src/lib/channelMeta';
import { recognizeVoice, voiceGrammar } from '../voiceReply.mjs';
import { deliveryKey, gowaSendMessageId } from '../gowaWebhook.mjs';
import { sendGowaPresentedReply, fetchGowaVoiceAudio } from '../gowaClient';
import { GOWA_BASE_URL, VOICE_ENABLED, VOICE_URL, VOICE_INTERNAL_SECRET, getGowaContext } from '../runtime';
import { resolveLocalCurrencyCode, type SupportedCurrencyCode } from '../../src/lib/geoCurrency';
import { traced, trackedFetch } from '../telemetry';
import {
  clearPendingIncomingMessage,
  isChatSuppressedByOwner,
  recordPendingIncomingMessage,
} from './privacyStateStore';

function reply(status:number,body:{sent?:boolean;allowed?:boolean;deduplicated?:boolean;reason?:string;error?:string;state?:string}) {return {status,body};}
export async function processInbound(payload:InboundJobPayload) {
  const {device,id,sender,message,audioPath,selectionId,audioOnly,selfKeyword,quotedMessageId,senderLid}=payload;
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
      let outboundImageUrl: string | undefined;
      let outboundImageCaption: string | undefined;
      let outboundFollowupTaskId: string | undefined;

      const buildQrCaption = (opts: {
        orderId?: string;
        amountDisplay?: string;
        currencyCode: string;
        qrCaption?: string;
        taskId?: string;
      }) => {
        const shortRef = formatShortTaskRef(opts.taskId);
        return [
          opts.orderId ? `Order #${opts.orderId}` : 'Payment QR Code',
          opts.amountDisplay ? `Amount: ${opts.amountDisplay} (${opts.currencyCode})` : `Currency: ${opts.currencyCode}`,
          opts.qrCaption || 'Scan QR code to complete payment.',
          shortRef ? `Ref: ${shortRef}` : '',
        ]
          .filter(Boolean)
          .join('\n')
          .slice(0, 1024);
      };

      const ownerSuppression = !selfKeyword
        ? isChatSuppressedByOwner(`user:${channel.device.user_id}`, device, sender)
        : { suppressed: false as const };
      if (ownerSuppression.suppressed) {
        if (message.trim()) {
          recordPendingIncomingMessage(
            `user:${channel.device.user_id}`,
            device,
            sender,
            id,
            message
          );
        }
        await transitionInboundDelivery(
          device,
          id,
          state,
          'SKIPPED',
          undefined,
          undefined,
          ownerSuppression.reason || 'AUTO_REPLY_PAUSED'
        );
        return reply(200, {
          allowed: true,
          sent: false,
          reason: ownerSuppression.reason || 'AUTO_REPLY_PAUSED',
        });
      }

      const isGeneralChannel = (channel.device.channel_summary?.business_mode || 'general') === 'general';
      const isNaturalText =
        !voice && !selectionId && digit === undefined && !selfKeyword && Boolean(message.trim());
      const naturalPaymentDone =
        !isGeneralChannel && isNaturalText && channel.device.bot_active && detectPaymentDoneMessage(message);
      const naturalGetQr =
        !isGeneralChannel &&
        isNaturalText &&
        channel.device.bot_active &&
        !naturalPaymentDone &&
        (detectGetQrMessage(message) || detectFocusedPaymentMode(message) === 'qr_code');

      let preHandledPaymentResult:
        | { allowed: boolean; reason: string; deduplicated: boolean; reply_text: string }
        | null = null;

      if (naturalPaymentDone) {
        const auth = await consumeMessageQuota(
          device,
          sender,
          'payment_done',
          deliveryKey(device, id),
          true,
          true
        );
        if (!auth.allowed) {
          preHandledPaymentResult = {
            allowed: false,
            reason: auth.reason || 'BLOCKED',
            deduplicated: !!auth.deduplicated,
            reply_text: '',
          };
        } else {
          const identifiers = extractMessageIdentifiers(message);
          const matchedTask = await findMatchingCustomerFollowupByIdentifiers(channel.device.user_id, {
            quotedMessageId,
            uuids: identifiers.uuids,
            shortRefs: identifiers.shortRefs,
            orderIds: identifiers.orderIds,
            sender,
            senderLid,
            preferPayment: true,
          }).catch(() => null);
          const payProfile = await getPaymentProfile(channel.device.user_id).catch(() => null);
          const localCurrency = resolveLocalCurrencyCode({
            explicitCurrency: matchedTask?.currency_code,
            profileCurrency: payProfile?.default_currency,
            requestCurrency: payload.currency,
            phoneDigits: matchedTask?.customer_contact || sender || businessPhone,
          });
          const formattedAmount = matchedTask?.amount_display
            ? formatAmountWithCurrency(matchedTask.amount_display, localCurrency)
            : '';
          const updatedTask = matchedTask
            ? await updateCustomerFollowupStatus(channel.device.user_id, matchedTask.id, {
                status: 'PAID',
                customer_feedback: message.trim().slice(0, 350),
              }).catch(() => matchedTask)
            : null;
          await notifyOwnerSelfCustomerPaid({
            userId: channel.device.user_id,
            device: channel.device,
            task: updatedTask || matchedTask,
            customerContact: matchedTask?.customer_contact || sender,
            customerReply: message,
            inboundMessageId: id,
            quotedMessageId,
            currencyCode: localCurrency,
            amountDisplay: formattedAmount,
          }).catch(() => {});

          const shortRef = formatShortTaskRef(matchedTask?.id);
          const replyLines = [
            'Thank you! We have recorded your payment confirmation and notified our team.',
            matchedTask?.order_id ? `Order #${matchedTask.order_id}` : '',
            formattedAmount ? `Amount: ${formattedAmount} (${localCurrency})` : '',
            shortRef ? `Ref: ${shortRef}` : '',
          ].filter(Boolean);

          preHandledPaymentResult = {
            allowed: true,
            reason: 'PAYMENT_DONE_CONFIRMED',
            deduplicated: !!auth.deduplicated,
            reply_text: replyLines.join('\n'),
          };
        }
      } else if (naturalGetQr) {
        const payProfile = await getPaymentProfile(channel.device.user_id).catch(() => null);
        const identifiers = extractMessageIdentifiers(message);
        const matchedTask = await findMatchingCustomerFollowupByIdentifiers(channel.device.user_id, {
          quotedMessageId,
          uuids: identifiers.uuids,
          shortRefs: identifiers.shortRefs,
          orderIds: identifiers.orderIds,
          sender,
          senderLid,
          preferPayment: true,
        }).catch(() => null);
        const localCurrency = resolveLocalCurrencyCode({
          explicitCurrency: matchedTask?.currency_code,
          profileCurrency: payProfile?.default_currency,
          requestCurrency: payload.currency,
          phoneDigits: matchedTask?.customer_contact || sender || businessPhone,
        });
        const formattedAmount = matchedTask?.amount_display
          ? formatAmountWithCurrency(matchedTask.amount_display, localCurrency)
          : '';
        const orderIdResolved = matchedTask?.order_id || identifiers.orderIds[0] || undefined;
        const shortRef = formatShortTaskRef(matchedTask?.id);
        const qrResolution = await resolvePaymentQrImageDataUrl({
          profile: payProfile,
          task: matchedTask,
          amountDisplay: formattedAmount,
          currencyCode: localCurrency,
          orderId: orderIdResolved,
          shortRef,
          forceGenerate: true,
        });
        const effectiveQr = qrResolution.qrDataUrl;
        const enabledModes = payProfile
          ? getEnabledPaymentModes(payProfile, {
              custom_qr_data_url: effectiveQr || undefined,
              custom_payment_link: matchedTask?.custom_payment_link || undefined,
            })
          : [];

        if (payProfile && (effectiveQr || enabledModes.length > 0)) {
          const auth = await consumeMessageQuota(
            device,
            sender,
            'pay_qr',
            deliveryKey(device, id),
            true,
            true
          );
          if (!auth.allowed) {
            preHandledPaymentResult = {
              allowed: false,
              reason: auth.reason || 'BLOCKED',
              deduplicated: !!auth.deduplicated,
              reply_text: '',
            };
          } else {
            const details = formatPaymentInstructionsText(payProfile, {
              focusMode: effectiveQr ? 'qr_code' : detectFocusedPaymentMode(message),
              orderId: orderIdResolved,
              amountDisplay: formattedAmount || undefined,
              currencyCode: localCurrency,
              taskId: matchedTask?.id || undefined,
              custom_qr_data_url: effectiveQr || undefined,
              custom_payment_link: matchedTask?.custom_payment_link || undefined,
              custom_payment_note: matchedTask?.custom_payment_note || undefined,
              omitLinksInText: true,
            });
            if (effectiveQr) {
              outboundImageUrl = effectiveQr;
              outboundImageCaption = buildQrCaption({
                orderId: orderIdResolved,
                amountDisplay: formattedAmount,
                currencyCode: localCurrency,
                qrCaption: payProfile.qr_caption,
                taskId: matchedTask?.id,
              });
            }
            outboundFollowupTaskId = matchedTask?.id;
            operationButtons = [
              {
                name: 'quick_reply',
                params: {
                  display_text: 'Payment Done',
                  id: operationSelectionId(scope, { kind: 'followup_paid', taskId: matchedTask?.id }),
                },
              },
              {
                name: 'quick_reply',
                params: {
                  display_text: 'Need Help',
                  id: operationSelectionId(scope, {
                    kind: 'followup_need_help',
                    taskId: matchedTask?.id,
                  }),
                },
              },
            ];
            preHandledPaymentResult = {
              allowed: true,
              reason: 'GET_QR_PAYMENT',
              deduplicated: !!auth.deduplicated,
              reply_text: details,
            };
          }
        }
      }

      let activeTriggerForButtons: string | undefined = isNaturalText ? message : undefined;
      const result = preHandledPaymentResult
        ? preHandledPaymentResult
        : voice || selectionId || digit!==undefined || selfKeyword ? await (async () => {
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
            activeTriggerForButtons = selected.trigger;
            const auth=await consumeMessageQuota(device,sender,selected.trigger,deliveryKey(device,id),true,false,selected);
            if (!auth.allowed) {
              return {allowed:false as const,reason:auth.reason||'BLOCKED',deduplicated:!!auth.deduplicated,reply_text:''};
            }
            const assistantEnabled = channel.secrets.assistant_enabled !== false;
            const assistantName =
              (typeof channel.secrets.assistant_name === 'string' && channel.secrets.assistant_name.trim()
                ? channel.secrets.assistant_name.trim()
                : DEFAULT_ASSISTANT_PERSONA.assistantName
              ).slice(0, 40);
            const assistantTone = isValidAssistantTone(channel.secrets.assistant_tone)
              ? channel.secrets.assistant_tone
              : DEFAULT_ASSISTANT_PERSONA.tone;
            const triggerMatch = matchConversationalIntent(selected.trigger);
            if (
              assistantEnabled &&
              isSocialMoment(triggerMatch.moment) &&
              isConversationalOverrideForRule(selected, selected.trigger, triggerMatch.moment)
            ) {
              const prior = getConversationMemory(device, sender);
              const conversational = await generateConversationalAssistantReply({
                incomingText: selected.trigger,
                targetLanguage: triggerMatch.language,
                persona: { assistantName, tone: assistantTone },
                turns: prior?.turns || [],
                recentReplies: prior?.recentReplies || [],
                moment: triggerMatch.moment,
                businessContext: channel.device.system_prompt || undefined,
                welcomeMessage: channel.device.welcome_message || undefined,
              });
              saveConversationMemory(device, sender, {
                userTurn: selected.trigger,
                assistantTurn: conversational.reply,
              });
              const showQuickOptions = shouldShowConversationalQuickReplies(conversational.moment);
              return {
                allowed: true,
                reason: 'CONVERSATIONAL_QUICK_REPLY',
                deduplicated: !!auth.deduplicated,
                reply_text: conversational.reply,
                interactive_options: showQuickOptions
                  ? conversational.quickReplies.map((qr) => ({
                      id: qr.id,
                      label: qr.label,
                      payload: qr.text,
                    }))
                  : [],
                suppress_buttons: !showQuickOptions,
              };
            }
            return {allowed:auth.allowed,reason:auth.reason||'BLOCKED',deduplicated:!!auth.deduplicated,reply_text:auth.matched_rule?.reply||''};
          }

          if (interactiveEnabled) {
            const quickOpt = resolveQuickOptionChoice(scope, selectionId);
            if (quickOpt) {
              activeTriggerForButtons = quickOpt.payload;
              const optReply = await executeChannelReply({
                gowaDeviceId: device,
                senderPhone: sender,
                messageText: quickOpt.payload,
                idempotencyKey: deliveryKey(device, id),
                deferOutboundLog: true,
                allowDefaultReply: true,
                regionalCurrency: payload.currency as SupportedCurrencyCode,
                quotedMessageId,
                senderLid,
              });
              if (!optReply.allowed) {
                return {
                  allowed: false as const,
                  reason: optReply.reason || 'BLOCKED',
                  deduplicated: !!optReply.deduplicated,
                  reply_text: '',
                };
              }
              return {
                allowed: true,
                reason: 'QUICK_OPTION_REPLY',
                deduplicated: !!optReply.deduplicated,
                reply_text: optReply.reply_text,
                interactive_options: optReply.interactive_options,
                suppress_buttons: optReply.suppress_buttons,
                allow_news_links: optReply.allow_news_links,
                payment_qr_url: optReply.payment_qr_url,
              };
            }
          }

          if (interactiveEnabled) {
            const recentTasks = await listCustomerFollowups(channel.device.user_id, 60).catch(() => []);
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

              const matchedTask = await findMatchingCustomerFollowupByIdentifiers(channel.device.user_id, {
                taskId: opMatch.taskId,
                quotedMessageId,
                sender,
                senderLid,
                preferPayment: true,
              }).catch(() => null);
              const targetTaskId = matchedTask?.id || opMatch.taskId;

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
                const localCurrency = resolveLocalCurrencyCode({
                  explicitCurrency: matchedTask?.currency_code,
                  profileCurrency: payProfile.default_currency,
                  requestCurrency: payload.currency,
                  phoneDigits: matchedTask?.customer_contact || sender || businessPhone,
                });
                const formattedAmount = matchedTask?.amount_display
                  ? formatAmountWithCurrency(matchedTask.amount_display, localCurrency)
                  : '';
                const qrResolution = await resolvePaymentQrImageDataUrl({
                  profile: payProfile,
                  task: matchedTask,
                  amountDisplay: formattedAmount,
                  currencyCode: localCurrency,
                  orderId: matchedTask?.order_id,
                  shortRef: formatShortTaskRef(targetTaskId),
                  forceGenerate: focusMode === 'qr_code',
                });
                const effectiveQr = qrResolution.qrDataUrl;
                const details = formatPaymentInstructionsText(payProfile, {
                  focusMode,
                  orderId: matchedTask?.order_id || undefined,
                  amountDisplay: formattedAmount || undefined,
                  currencyCode: localCurrency,
                  taskId: targetTaskId,
                  custom_qr_data_url: effectiveQr || undefined,
                  custom_payment_link: matchedTask?.custom_payment_link || undefined,
                  custom_payment_note: matchedTask?.custom_payment_note || undefined,
                  omitLinksInText: true,
                });
                if (focusMode === 'qr_code' && effectiveQr) {
                  outboundImageUrl = effectiveQr;
                  outboundImageCaption = buildQrCaption({
                    orderId: matchedTask?.order_id,
                    amountDisplay: formattedAmount,
                    currencyCode: localCurrency,
                    qrCaption: payProfile.qr_caption,
                    taskId: targetTaskId,
                  });
                }
                outboundFollowupTaskId = targetTaskId;
                operationButtons = [
                  {
                    name: 'quick_reply',
                    params: {
                      display_text: 'Payment Done',
                      id: operationSelectionId(scope, { kind: 'followup_paid', taskId: targetTaskId }),
                    },
                  },
                  {
                    name: 'quick_reply',
                    params: {
                      display_text: 'Need Help',
                      id: operationSelectionId(scope, { kind: 'followup_need_help', taskId: targetTaskId }),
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
                const payProfile = await getPaymentProfile(channel.device.user_id).catch(() => null);
                const localCurrency = resolveLocalCurrencyCode({
                  explicitCurrency: matchedTask?.currency_code,
                  profileCurrency: payProfile?.default_currency,
                  requestCurrency: payload.currency,
                  phoneDigits: matchedTask?.customer_contact || sender || businessPhone,
                });
                const formattedAmount = matchedTask?.amount_display
                  ? formatAmountWithCurrency(matchedTask.amount_display, localCurrency)
                  : '';
                const updatedTask = targetTaskId
                  ? await updateCustomerFollowupStatus(channel.device.user_id, targetTaskId, {
                      status: 'PAID',
                      customer_feedback: 'Customer tapped Payment Done button',
                    }).catch(() => matchedTask)
                  : null;
                await notifyOwnerSelfCustomerPaid({
                  userId: channel.device.user_id,
                  device: channel.device,
                  task: updatedTask || matchedTask,
                  customerContact: matchedTask?.customer_contact || sender,
                  customerReply: 'Customer tapped Payment Done button',
                  inboundMessageId: id,
                  quotedMessageId,
                  currencyCode: localCurrency,
                  amountDisplay: formattedAmount,
                }).catch(() => {});

                const shortRef = formatShortTaskRef(targetTaskId);
                const replyLines = [
                  'Thank you! We have noted your payment confirmation and notified our team.',
                  matchedTask?.order_id ? `Order #${matchedTask.order_id}` : '',
                  formattedAmount ? `Amount: ${formattedAmount} (${localCurrency})` : '',
                  shortRef ? `Ref: ${shortRef}` : '',
                ].filter(Boolean);

                return {
                  allowed: true,
                  reason: 'BUTTON_OPERATION',
                  deduplicated: !!auth.deduplicated,
                  reply_text: replyLines.join('\n'),
                };
              }

              if (opMatch.kind === 'followup_confirm_ok') {
                if (targetTaskId) {
                  await updateCustomerFollowupStatus(channel.device.user_id, targetTaskId, {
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
                if (targetTaskId) {
                  await updateCustomerFollowupStatus(channel.device.user_id, targetTaskId, {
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
      })() : await executeChannelReply({gowaDeviceId:device,senderPhone:sender,messageText:message,idempotencyKey:deliveryKey(device,id),deferOutboundLog:true,allowDefaultReply:true,regionalCurrency:payload.currency as SupportedCurrencyCode,quotedMessageId,senderLid});
      if (result.deduplicated) {
        await transitionInboundDelivery(device,id,state,'REVIEW',undefined,undefined,'PRIOR_QUOTA_CLAIM');
        return reply(409,{error:'Prior quota consumption requires reconciliation'});
      }
      if (!result.allowed || !result.reply_text) {
        const reason =
          result.allowed === false
            ? result.reason
            : ('skip_reason' in result && result.skip_reason) || 'NO_REPLY_GENERATED';
        await transitionInboundDelivery(device,id,state,'SKIPPED',undefined,undefined,reason);
        return reply(200,{allowed:result.allowed,sent:false,reason});
      }
      const effectiveImage =
        outboundImageUrl ||
        ('payment_qr_url' in result && result.payment_qr_url ? result.payment_qr_url : undefined);
      const imageAddon = effectiveImage
        ? {
            image_data_url: effectiveImage,
            ...(outboundImageCaption ? { image_caption: outboundImageCaption } : {}),
          }
        : {};
      const presentation=voice && menu
        ? {body:menu.body,buttons:menu.buttons}
        : operationButtons && interactiveEnabled
          ? {body:stripLinksFromMessageText(result.reply_text),buttons:operationButtons,...imageAddon}
          : !voice && digit===undefined
            ? {...presentWhatsAppReply({text:result.reply_text,rules:channel.device.keyword_rules,
                options:'interactive_options' in result?result.interactive_options:undefined,scope,
                enabled:interactiveEnabled && !('suppress_buttons' in result && result.suppress_buttons),
                choices:!('suppress_buttons' in result && result.suppress_buttons),
                allowNewsLinks:'allow_news_links' in result && result.allow_news_links === true,
                native:true,businessPhone,
                activeTrigger:activeTriggerForButtons}),...imageAddon}
            : {body:stripLinksFromMessageText(result.reply_text),buttons:[],...imageAddon};
      await prepareInboundSend(device,id,presentation.body);
      state = 'SENDING';
      const sent=await traced(presentation.buttons.length?'gowa_menu':'gowa_send',
        ()=>sendGowaPresentedReply(getGowaContext(),device,sender,presentation,deliveryKey(device,id)));
      const providerMsgId = gowaSendMessageId(sent);
      await transitionInboundDelivery(device,id,state,'SENT',providerMsgId,sender,undefined,session);
      if (!selfKeyword) {
        clearPendingIncomingMessage(`user:${channel.device.user_id}`, device, sender);
      }
      if (outboundFollowupTaskId && providerMsgId) {
        await updateCustomerFollowupOutboundMessageId(
          channel.device.user_id,
          outboundFollowupTaskId,
          providerMsgId
        ).catch(() => {});
      }
      return reply(200,{allowed:true,sent:true});
    } catch {
      if (claimed) await transitionInboundDelivery(device,id,state,'REVIEW',undefined,undefined,'DELIVERY_UNCONFIRMED').catch(() => {});
      return reply(502,{error:'Inbound processing or delivery requires reconciliation'});
    }
  });
}
