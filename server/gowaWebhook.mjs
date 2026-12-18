import { validAudioPath } from './voiceReply.mjs';
import { createHmac, timingSafeEqual, createHash } from 'node:crypto';

export const N8N_PATH = '/webhook/relaywa-managed-gowa-inbound';
const LEGACY_N8N_PATH = '/webhook/gowa-inbound';
export const GOWA_INGRESS_PATH = '/api/webhooks/gowa/inbound';

function validSignature(value, expected) {
  return typeof value === 'string' && /^sha256=[a-f0-9]{64}$/i.test(value)
    && timingSafeEqual(Buffer.from(value.slice(7), 'hex'), expected);
}

// GOWA v10.5.0 signs both the unmodified body and timestamp + body.
export function verifyGowaWebhook(raw, headers, secret, now = Date.now()) {
  if (!Buffer.isBuffer(raw) || typeof secret !== 'string' || !secret.trim()) return false;
  const timestamp = headers['x-webhook-timestamp'];
  if (typeof timestamp !== 'string' || !/^\d{10}$/.test(timestamp)
      || Math.abs(Math.floor(now / 1000) - Number(timestamp)) > 300) return false;
  const bodyMac = createHmac('sha256', secret).update(raw).digest();
  const freshMac = createHmac('sha256', secret).update(timestamp + '.').update(raw).digest();
  return validSignature(headers['x-hub-signature-256'], bodyMac)
    && validSignature(headers['x-webhook-signature-256'], freshMac);
}

// Only verified one-to-one text or OGG voice messages with a confirmed phone or direct LID JID are eligible.
export function normalizeGowaWebhook(event, allowAudioMetadata = false, allowOwnerCommands = false, allowSelfKeywords = false) {
  if (!event || typeof event !== 'object' || typeof event.event !== 'string') return { kind: 'invalid' };
  if (event.event !== 'message') return { kind: 'ignored' };
  const p = event.payload;
  if (!p || typeof p !== 'object' || typeof p.is_from_me !== 'boolean') return { kind: 'invalid' };
  if (p.source === 'api' || event.source === 'api') return {kind:'ignored'};
  if (p.is_from_me) {
    // v10.5 API-originated outgoing callbacks carry source=api. Never execute them.
    const phoneJidUser = (jid) => {
      const m = /^([1-9]\d{6,14})(?::\d+)?@s\.whatsapp\.net$/i.exec(String(jid || '').trim());
      return m ? m[1] : '';
    };
    const ownerUser = phoneJidUser(event.device_jid);
    const fromUser = phoneJidUser(p.from);
    const chatUser = phoneJidUser(p.chat_id);
    const isSelfChat = Boolean(ownerUser && chatUser && ownerUser === chatUser);
    if (!allowOwnerCommands && !(allowSelfKeywords && isSelfChat)) return {kind:'ignored'};
    if (!chatUser || !fromUser || !ownerUser || fromUser !== ownerUser || p.audio !== undefined) {
      return {kind:'ignored'};
    }

    let ownerChoice = p.selection?.selected_id;
    if (p.selection === undefined && p.interactive_reply !== undefined) {
      const r = p.interactive_reply;
      if (r?.kind === 'native_flow' && typeof r.response_json === 'string' && r.response_json.length <= 4096) {
        try { ownerChoice = JSON.parse(r.response_json)?.id; } catch { return { kind: 'ignored' }; }
      } else if (['button', 'template_button', 'list'].includes(r?.kind)) {
        ownerChoice = r.id;
      }
    }
    if (p.selection !== undefined && !['interactive', 'list', 'buttons', 'template'].includes(p.selection?.kind)) {
      return { kind: 'ignored' };
    }
    if (ownerChoice !== undefined) {
      if (!isSelfChat || typeof ownerChoice !== 'string' || !/^rw1_[A-Za-z0-9_-]{24}$/.test(ownerChoice)) {
        return { kind: 'ignored' };
      }
      if (typeof event.device_id!=='string'||!event.device_id.trim()||event.device_id.length>100||
          typeof p.id!=='string'||!p.id.trim()||p.id.length>200) return {kind:'invalid'};
      return {kind:'owner',body:{owner_command:true,gowa_device_id:event.device_id,chat_jid:p.chat_id,
        sender_jid:p.from,owner_jid:event.device_jid,message_id:p.id,selection_id:ownerChoice}};
    }

    if (typeof p.body !== 'string' || !p.body.trim()) return {kind:'ignored'};
    if(typeof event.device_id!=='string'||!event.device_id.trim()||event.device_id.length>100||
       typeof p.id!=='string'||!p.id.trim()||p.id.length>200||p.body.trim().length>2000) return {kind:'invalid'};
    return {kind:'owner',body:{owner_command:true,gowa_device_id:event.device_id,chat_jid:p.chat_id,
      sender_jid:p.from,owner_jid:event.device_jid,message_id:p.id,message_text:p.body.trim()}};
  }
  if (typeof p.chat_id !== 'string' || typeof p.from !== 'string') return { kind: 'invalid' };
  const direct = /^(\d{5,15})@s\.whatsapp\.net$/;
  const lid = /^\d{5,20}@lid$/;
  const sender = direct.exec(p.from);
  // The LID user part is NOT a phone number. Pass the complete JID only when
  // the signed event identifies the same direct LID chat (or a resolved phone sender).
  let recipient;
  if (sender && (direct.test(p.chat_id) || (lid.test(p.chat_id) && p.from_lid===p.chat_id))) recipient=sender[1];
  else if (lid.test(p.from) && p.chat_id===p.from) recipient=p.from;
  else return { kind: 'ignored' };
  let choice=p.selection?.selected_id;
  if (p.selection===undefined && p.interactive_reply!==undefined) {
    const r=p.interactive_reply;
    if (r?.kind==='native_flow' && typeof r.response_json==='string' && r.response_json.length<=4096) {
      try { choice=JSON.parse(r.response_json)?.id; } catch { return {kind:'ignored'}; }
    } else if (['button','template_button','list'].includes(r?.kind)) choice=r.id;
    if (typeof choice!=='string' || !/^rw1_[A-Za-z0-9_-]{24}$/.test(choice) || p.audio!==undefined) return {kind:'ignored'};
  }
  if (p.selection !== undefined && (!['interactive','list','buttons','template'].includes(p.selection?.kind)
      || typeof choice!=='string' || !/^rw1_[A-Za-z0-9_-]{24}$/.test(choice) || p.audio!==undefined)) return {kind:'ignored'};
  // GOWA can emit URL metadata instead of downloading media. Discard the URL here.
  const audioOnly=allowAudioMetadata && p.audio && typeof p.audio==='object' && typeof p.audio.url==='string' && !!p.audio.url;
  const text = !choice && !p.audio && typeof p.body === 'string' ? p.body.trim() : '';
  if (!choice && !text && !p.audio) return { kind: 'ignored' };
  if (!choice && !text && !audioOnly && !validAudioPath(p.audio)) return { kind: 'invalid' };
  if (typeof event.device_id !== 'string' || !event.device_id.trim() || event.device_id.length > 100
    || event.device_id !== event.device_id.trim() || typeof p.id !== 'string' || !p.id.trim()
    || p.id !== p.id.trim() || p.id.length > 200 || text.length > 1000) return { kind: 'invalid' };
  const rawQuotedId =
    p.replied_to_id ??
    p.quoted_message_id ??
    p.reply_to?.id ??
    p.quoted?.id ??
    p.context?.stanza_id ??
    p.context?.id;
  const quotedMessageId =
    typeof rawQuotedId === 'string' && rawQuotedId.trim() && rawQuotedId.trim().length <= 200
      ? rawQuotedId.trim()
      : '';
  const senderLid =
    typeof p.from_lid === 'string' && lid.test(p.from_lid.trim()) ? p.from_lid.trim() : '';

  return { kind: 'message', body: {
    gowa_device_id: event.device_id,
    sender_phone: recipient,
    message_id: p.id,
    ...(choice ? {selection_id:choice} : text ? {message_text:text} : audioOnly ? {audio_only:true} : {audio_path:p.audio}),
    ...(quotedMessageId ? { quoted_message_id: quotedMessageId } : {}),
    ...(senderLid && recipient !== senderLid ? { sender_lid: senderLid } : {}),
  }};
}

export function validateN8nInboundUrl(value) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash
      || (url.pathname !== N8N_PATH && url.pathname !== LEGACY_N8N_PATH)) throw new Error('Invalid N8N_INBOUND_URL');
  // Never deliver messages or the internal secret to the legacy path, which may belong to an older workflow.
  url.pathname = N8N_PATH;
  // Only operator-configured fixed destinations are accepted, never event-provided URLs.
  return url.toString();
}

export async function dispatchToN8n(url, secret, body, fetchImpl = fetch) {
  if (!secret) throw new Error('Missing internal secret');
  const response = await fetchImpl(validateN8nInboundUrl(url), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(35000),
    headers: { 'content-type': 'application/json', 'x-internal-secret': secret },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error('n8n execution failed');
  const result = await response.json();
  // A durable async enqueue acknowledgement must never be represented as SENT.
  if (result && 'queued' in Object(result)) {
    if (result.queued !== true || result.sent !== false || typeof result.deduplicated !== 'boolean') throw Error('Invalid queue acknowledgement');
    return {queued:true,sent:false,deduplicated:result.deduplicated};
  }
  if (!result || typeof result.sent !== 'boolean'
    || (result.deduplicated !== true && typeof result.allowed !== 'boolean')
    || (result.sent && result.deduplicated !== true && result.allowed !== true)) {
    throw new Error('Invalid n8n delivery acknowledgement');
  }
  const reason=typeof result.reason==='string' && /^[A-Z0-9_]{1,64}$/.test(result.reason) ? result.reason : undefined;
  if(body.owner_command===true && typeof result.handled!=='boolean')throw Error('Invalid owner acknowledgement');
  return { sent: result.sent, deduplicated: result.deduplicated === true,
    ...(body.owner_command===true?{handled:result.handled}:{}), ...(reason ? {reason}: {}) };
}

export function deliveryKey(device, id) {
  return 'relaywa-' + createHash('sha256').update(JSON.stringify([device, id])).digest('hex');
}

export function gowaSendMessageId(response) {
  const id = response?.results?.message_id;
  if (response?.code !== 'SUCCESS' || typeof id !== 'string' || !id.trim() || id.length > 200) {
    throw new Error('GOWA did not confirm an immediate message send');
  }
  return id;
}
