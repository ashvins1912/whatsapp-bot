import type { Express } from 'express';
import { claimOwnerCommandKey, createCustomerFollowup, findChannelWithSecretsBySlug, getPaymentProfile,
  recordOutboundFollowupResult, reserveOutboundFollowupQuota } from '../db';
import { dispatchFollowupTaskMessage } from './commerce';
import { deliveryKey } from '../gowaWebhook.mjs';
import { sendGowaTextMessage } from '../gowaClient';
import { getGowaContext, GOWA_BASE_URL, internalSecretMiddleware, OWNER_COMMANDS_ENABLED, SELF_KEYWORD_REPLIES_ENABLED } from '../runtime';
import { processInbound } from '../services/inbound';
import { matchKeywordIntelligent } from '../../src/lib/intelligentMatcher';
import { tenantScope } from '../tenantScope';
import { formatAmountWithCurrency, OWNER_COMMAND_LABELS, ownerCommandErrorText,
  ownerCommandHelpText, parseOwnerCommand } from '../../src/lib/ownerCommands';

const phoneJid = /^([1-9]\d{6,14})@s\.whatsapp\.net$/;

export function registerOwnerCommandRoutes(app: Express) {
  app.post('/api/internal/n8n/owner-command', internalSecretMiddleware, async (req, res) => {
    const outcome = (reason: string, handled = false, sent = false, deduplicated = false, allowed = true) =>
      res.json({ handled, sent, deduplicated, allowed, reason });
    if (!OWNER_COMMANDS_ENABLED && !SELF_KEYWORD_REPLIES_ENABLED) return outcome('OWNER_COMMANDS_DISABLED');
    const { owner_command, gowa_device_id: deviceId, chat_jid, sender_jid, owner_jid, message_id: id, message_text: text } = req.body || {};
    if (owner_command !== true || typeof deviceId !== 'string' || !deviceId.trim() || deviceId.length > 100 ||
        typeof id !== 'string' || !id.trim() || id.length > 200 || typeof text !== 'string' || !text.trim() || text.length > 500 ||
        typeof chat_jid !== 'string' || typeof sender_jid !== 'string' || typeof owner_jid !== 'string')
      return res.status(400).json({error:'Invalid normalized owner command'});
    const chat = phoneJid.exec(chat_jid)?.[1], sender = phoneJid.exec(sender_jid)?.[1], owner = phoneJid.exec(owner_jid)?.[1];
    if (!chat || !sender || !owner || owner !== sender) return outcome('UNSUPPORTED_OWNER_IDENTITY');
    if (chat!==owner && !OWNER_COMMANDS_ENABLED) return outcome('OWNER_COMMANDS_DISABLED');
    if (!GOWA_BASE_URL) return res.status(503).json({ error:'GOWA unavailable' });
    try {
      const found = await findChannelWithSecretsBySlug(deviceId);
      const device = found?.device;
      if (!device || device.channel_type !== 'WHATSAPP_GOWA' || device.connection_status !== 'CONNECTED' ||
          device.phone_number?.replace(/^\+/, '') !== owner) return outcome('UNVERIFIED_OWNER');
      const parsed = parseOwnerCommand(text, {chat:chat===owner?'self':'customer',ownerDigits:owner,chatDigits:chat});
      // Verified Message Yourself text can exercise the real saved keyword path even
      // with owner commands disabled. Explicit /commands and valid targeted
      // follow-ups retain precedence. Never execute AI or commerce side effects here.
      const selfRule=chat===owner && SELF_KEYWORD_REPLIES_ENABLED && !text.trim().startsWith('/')
        ? matchKeywordIntelligent(text,device.keyword_rules).rule : null;
      const targetedCommand=parsed.kind==='command' && parsed.command.action!=='HELP';
      if(selfRule && (!OWNER_COMMANDS_ENABLED || !targetedCommand)){
        const result=await processInbound({device:deviceId,id,sender:owner,message:text,selfKeyword:true,currency:'USD'});
        if(result.status!==200)return res.status(result.status).json(result.body);
        return outcome(result.body.sent?'SELF_KEYWORD_SENT':result.body.reason||'SELF_KEYWORD_SKIPPED',
          true,result.body.sent===true,result.body.deduplicated===true,result.body.allowed!==false);
      }
      if (!OWNER_COMMANDS_ENABLED) return outcome('NOT_A_COMMAND');
      if (parsed.kind === 'not_command') return outcome('NOT_A_COMMAND');
      if (!(await claimOwnerCommandKey(deviceId,id))) return outcome('OWNER_COMMAND_ALREADY_CLAIMED',true,false,true);
      return await tenantScope(device.user_id,async()=>{
        // Confirmations go only to the verified owner. Each is budgeted independently.
        const confirm = async (message: string) => {
          try {
            const quota=await reserveOutboundFollowupQuota({userId:device.user_id,deviceId:device.id});
            if(!quota.ok)return false;
            let sent=false;
            try { await sendGowaTextMessage(getGowaContext(),deviceId,owner,message,deliveryKey(deviceId,'owner-confirm:'+id)); sent=true; }
            finally { await recordOutboundFollowupResult({userId:device.user_id,deviceId:device.id,recipientContact:owner,sent,message}); }
            return sent;
          } catch { return false; }
        };
        if (parsed.kind === 'error') {
          const confirmed=await confirm(ownerCommandErrorText(parsed.keyword,parsed.error));
          return outcome(confirmed?'OWNER_ERROR_CONFIRMED':'OWNER_CONFIRMATION_UNAVAILABLE',true);
        }
        const command=parsed.command;
        if(command.action==='HELP'){
          const confirmed=await confirm(ownerCommandHelpText());
          return outcome(confirmed?'OWNER_HELP_CONFIRMED':'OWNER_CONFIRMATION_UNAVAILABLE',true);
        }
        // The parser never permits a customer-chat command to target a different number.
        if(!/^[1-9]\d{7,14}$/.test(command.target_phone)||command.target_phone===owner)
          return outcome('INVALID_CUSTOMER_TARGET',true);
        const profile=await getPaymentProfile(device.user_id);
        const task=await createCustomerFollowup(device.user_id,{
          device_id:device.id, trigger_type:command.action, customer_name:'',customer_contact:command.target_phone,
          order_id:command.order_id,product_name:command.note,
          amount_display:formatAmountWithCurrency(command.amount_display,profile.default_currency),status:'SCHEDULED',
        });
        const label=OWNER_COMMAND_LABELS[command.action];
        try {
          const result=await dispatchFollowupTaskMessage({userId:device.user_id,taskId:task.id,idempotencyKey:deliveryKey(deviceId,'owner-send:'+id)});
          await confirm(result.dispatched ? '✅ '+label+' sent to +'+command.target_phone :
            '⚠️ '+label+' saved. Delivery is unconfirmed. Verify the chat before resending from Orders & Payments.');
          return outcome(result.dispatched?'OWNER_CUSTOMER_SENT':'OWNER_DELIVERY_UNCONFIRMED',true,result.dispatched);
        } catch (error) {
          const reason=error instanceof Error?error.message:'';
          if(reason==='QUOTA_EXCEEDED'||reason==='SUBSCRIPTION_INACTIVE')return outcome(reason,true,false,false,false);
          return res.status(502).json({error:'Owner delivery requires reconciliation'});
        }
      });
    } catch {
      return res.status(502).json({error:'Owner command requires reconciliation'});
    }
  });
}
