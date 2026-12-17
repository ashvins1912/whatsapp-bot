import { trackedFetch } from './telemetry';
import { validAudioPath, MAX_VOICE_BYTES } from './voiceReply.mjs';
import { gowaSendMessageId } from './gowaWebhook.mjs';
import { pinnedFetch } from './tlsPinning';
export interface GowaClientContext {
  baseUrl: string;
  basicAuth?: string;
  fetchImpl?: typeof fetch;
}

export interface GowaQrOrStatusResult {
  status: 'CONNECTED' | 'QR_READY';
  phone_number: string | null;
  qr_link: string | null;
  qr_duration: number;
}

export interface GowaDeviceStatusResult {
  status: 'CONNECTED' | 'QR_READY' | 'DISCONNECTED';
  phone_number: string | null;
}

export const MIN_QR_HOLD_SECONDS = 120; // Hold active QR steady for at least 2 minutes

const qrSessionCache = new Map<
  string,
  {
    result: GowaQrOrStatusResult;
    expiresAt: number;
  }
>();

export function clearGowaQrCache(gowaDeviceId?: string): void {
  if (gowaDeviceId) {
    qrSessionCache.delete(gowaDeviceId);
  } else {
    qrSessionCache.clear();
  }
}

export class GowaHttpError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'GowaHttpError';
    this.status = status;
    this.code = code;
  }
}

export function normalizeGowaBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

export function buildGowaHeaders(
  basicAuth = '',
  extra: Record<string, string> = {}
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extra,
  };
  if (basicAuth.trim()) {
    headers['Authorization'] = `Basic ${Buffer.from(basicAuth.trim()).toString('base64')}`;
  }
  return headers;
}

export function resolveGowaAssetUrl(baseUrl: string, assetUrlOrPath: string): string {
  const trimmed = assetUrlOrPath.trim();
  if (!trimmed) return '';
  if (/^data:image\/[a-zA-Z0-9.+-]+;base64,/i.test(trimmed)) {
    return trimmed;
  }

  const normalizedBase = normalizeGowaBaseUrl(baseUrl);
  if (!normalizedBase) return trimmed;

  try {
    const baseParsed = new URL(normalizedBase);
    const basePathPrefix = baseParsed.pathname.replace(/\/+$/, '');

    if (trimmed.startsWith('/')) {
      const pathWithPrefix =
        basePathPrefix && !trimmed.startsWith(`${basePathPrefix}/`)
          ? `${basePathPrefix}${trimmed}`
          : trimmed;
      return `${baseParsed.origin}${pathWithPrefix}`;
    }

    const assetParsed = new URL(trimmed);
    const isInternalLocalHost =
      assetParsed.hostname === 'localhost' ||
      assetParsed.hostname === '127.0.0.1' ||
      assetParsed.hostname === '0.0.0.0';

    if (isInternalLocalHost) {
      const pathWithPrefix =
        basePathPrefix && !assetParsed.pathname.startsWith(`${basePathPrefix}/`)
          ? `${basePathPrefix}${assetParsed.pathname}`
          : assetParsed.pathname;
      return `${baseParsed.origin}${pathWithPrefix}${assetParsed.search}`;
    }

    return assetParsed.toString();
  } catch {
    return trimmed;
  }
}

async function requestGowaJson(
  ctx: GowaClientContext,
  endpointPath: string,
  options: { method?: string; body?: string; headers?: Record<string, string> } = {}
): Promise<Record<string, unknown>> {
  const baseUrl = normalizeGowaBaseUrl(ctx.baseUrl);
  const fetchFn = ctx.fetchImpl || trackedFetch('gowa_http',process.env.GOWA_TLS_PINS ? pinnedFetch(process.env.GOWA_TLS_PINS.split(',').map(p => p.trim()), process.env.GOWA_TLS_CA_PEM) : fetch);
  const normalizedPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;

  const res = await fetchFn(`${baseUrl}${normalizedPath}`, {
    method: options.method || 'GET',
    body: options.body,
    headers: buildGowaHeaders(ctx.basicAuth, options.headers || {}),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }

  if (!res.ok) {
    const msg = String(json?.message || json?.error || `GOWA HTTP ${res.status}`);
    const code = typeof json?.code === 'string' ? json.code : undefined;
    throw new GowaHttpError(msg, res.status, code);
  }

  return json;
}

export function extractGowaDeviceStatus(
  payload: Record<string, unknown>,
  fallbackPhone: string | null = null
): { connected: boolean; phone: string | null } {
  const results = (payload.results && typeof payload.results === 'object'
    ? payload.results
    : payload) as Record<string, unknown>;

  const jidRaw = results.jid || results.device || '';
  const jid = typeof jidRaw === 'string' ? jidRaw.trim() : '';
  const connectedFlag = results.is_connected ?? results.connected;
  const loggedInFlag = results.is_logged_in ?? results.logged_in;
  // A stored JID alone does not establish a live v10 session.
  const connected = typeof connectedFlag === 'boolean' || typeof loggedInFlag === 'boolean'
    ? connectedFlag !== false && loggedInFlag !== false && (connectedFlag === true || loggedInFlag === true)
    : Boolean(jid && jid.includes('@'));

  const phone = jid
    ? jid.split('@')[0].split(':')[0] || fallbackPhone
    : typeof results.phone === 'string' && results.phone.trim()
      ? results.phone.trim()
      : fallbackPhone;

  return { connected, phone };
}

async function fetchGowaQrImageAsDataUrl(
  ctx: GowaClientContext,
  rawQrLink: string
): Promise<string | null> {
  const trimmed = rawQrLink.trim();
  if (!trimmed) return null;
  if (/^data:image\/[a-zA-Z0-9.+-]+;base64,/i.test(trimmed)) {
    return trimmed;
  }

  const targetUrl = resolveGowaAssetUrl(ctx.baseUrl, trimmed);
  if (!targetUrl || new URL(targetUrl).origin !== new URL(ctx.baseUrl).origin) return null;

  const fetchFn = ctx.fetchImpl || trackedFetch('gowa_http',process.env.GOWA_TLS_PINS ? pinnedFetch(process.env.GOWA_TLS_PINS.split(',').map(p => p.trim()), process.env.GOWA_TLS_CA_PEM) : fetch);
  try {
    const headers: Record<string, string> = {};
    if (ctx.basicAuth?.trim()) {
      headers['Authorization'] = `Basic ${Buffer.from(ctx.basicAuth.trim()).toString('base64')}`;
    }

    const res = await fetchFn(targetUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return null;
    }

    const contentType = res.headers.get('content-type') || 'image/png';
    if (!contentType.toLowerCase().startsWith('image/')) {
      return null;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return `data:${contentType.split(';')[0].trim()};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

export async function ensureGowaDeviceRegistered(
  ctx: GowaClientContext,
  gowaDeviceId: string
): Promise<void> {
  try {
    await requestGowaJson(ctx, '/devices', {
      method: 'POST',
      body: JSON.stringify({ device_id: gowaDeviceId }),
    });
  } catch (err) {
    if (err instanceof GowaHttpError) {
      const lower = err.message.toLowerCase();
      if (
        err.status === 409 ||
        err.status === 404 ||
        err.status === 405 ||
        lower.includes('already exist')
      ) {
        return;
      }
    }
    throw err;
  }
}

export async function checkGowaDeviceStatus(
  ctx: GowaClientContext,
  gowaDeviceId: string,
  currentPhone: string | null = null
): Promise<GowaDeviceStatusResult> {
  const encodedId = encodeURIComponent(gowaDeviceId);

  try {
    const statusResp = await requestGowaJson(ctx, `/devices/${encodedId}/status`, { method: 'GET' });
    const parsed = extractGowaDeviceStatus(statusResp, currentPhone);
    if (parsed.connected) {
      qrSessionCache.delete(gowaDeviceId);
      return { status: 'CONNECTED', phone_number: parsed.phone };
    }
    return { status: 'QR_READY', phone_number: parsed.phone };
  } catch (err) {
    if (!(err instanceof GowaHttpError) || ![400, 404, 405, 501].includes(err.status)) {
      throw err;
    }
  }

  // Fallback for GOWA builds exposing GET /devices/:device_id or GET /app/devices
  try {
    const devResp = await requestGowaJson(ctx, `/devices/${encodedId}`, { method: 'GET' });
    const parsed = extractGowaDeviceStatus(devResp, currentPhone);
    if (parsed.connected) {
      qrSessionCache.delete(gowaDeviceId);
      return { status: 'CONNECTED', phone_number: parsed.phone };
    }
    return { status: 'QR_READY', phone_number: parsed.phone };
  } catch {
    return { status: 'QR_READY', phone_number: currentPhone };
  }
}

export async function fetchGowaQrOrStatus(
  ctx: GowaClientContext,
  gowaDeviceId: string,
  currentPhone: string | null = null,
  options: { forceRefresh?: boolean; minHoldSeconds?: number } = {}
): Promise<GowaQrOrStatusResult> {
  const encodedId = encodeURIComponent(gowaDeviceId);
  const holdSeconds = Math.max(MIN_QR_HOLD_SECONDS, options.minHoldSeconds || MIN_QR_HOLD_SECONDS);

  // 1. Always check device connection status first without regenerating QR
  const statusRes = await checkGowaDeviceStatus(ctx, gowaDeviceId, currentPhone);
  if (statusRes.status === 'CONNECTED') {
    qrSessionCache.delete(gowaDeviceId);
    return {
      status: 'CONNECTED',
      phone_number: statusRes.phone_number,
      qr_link: null,
      qr_duration: 0,
    };
  }

  // 2. Keep active QR steady for at least 2 minutes so frequent modal mounts/polls never cancel handshake
  const cached = qrSessionCache.get(gowaDeviceId);
  if (!options.forceRefresh && cached && Date.now() < cached.expiresAt) {
    const remainingSec = Math.max(1, Math.ceil((cached.expiresAt - Date.now()) / 1000));
    return {
      ...cached.result,
      qr_duration: remainingSec,
    };
  }

  // 3. Request QR login via GOWA v10+ (/devices/:device_id/login) with auto-register & legacy fallback (/app/login)
  let loginResp: Record<string, unknown> | null = null;
  let lastError: unknown = null;

  const tryLoginV10 = async (): Promise<Record<string, unknown>> =>
    requestGowaJson(ctx, `/devices/${encodedId}/login`, { method: 'GET' });

  try {
    loginResp = await tryLoginV10();
  } catch (err) {
    lastError = err;
    if (err instanceof GowaHttpError) {
      const msgLower = err.message.toLowerCase();

      if (
        msgLower.includes('already logged in') ||
        msgLower.includes('already connected') ||
        msgLower.includes('session already')
      ) {
        const recheck = await checkGowaDeviceStatus(ctx, gowaDeviceId, currentPhone);
        qrSessionCache.delete(gowaDeviceId);
        return {
          status: 'CONNECTED',
          phone_number: recheck.phone_number,
          qr_link: null,
          qr_duration: 0,
        };
      }

      if (err.status === 404 || err.status === 405 || err.status === 501) {
        await ensureGowaDeviceRegistered(ctx, gowaDeviceId).catch(() => {});
        try {
          loginResp = await tryLoginV10();
          lastError = null;
        } catch (retryErr) {
          lastError = retryErr;
          if (retryErr instanceof GowaHttpError && [404, 405, 501].includes(retryErr.status)) {
            loginResp = await requestGowaJson(ctx, '/app/login', {
              method: 'GET',
              headers: { 'X-Device-Id': gowaDeviceId },
            });
            lastError = null;
          }
        }
      }
    }
  }

  if (!loginResp) {
    if (lastError instanceof Error) throw lastError;
    throw new GowaHttpError('Failed to fetch QR code from GOWA', 502);
  }

  const results = (loginResp.results && typeof loginResp.results === 'object'
    ? loginResp.results
    : loginResp) as Record<string, unknown>;

  const statusCheck = extractGowaDeviceStatus(loginResp, currentPhone);
  if (statusCheck.connected) {
    qrSessionCache.delete(gowaDeviceId);
    return {
      status: 'CONNECTED',
      phone_number: statusCheck.phone,
      qr_link: null,
      qr_duration: 0,
    };
  }

  const rawQr = String(results.qr_link || results.qr_code || results.qr || '').trim();
  const qrDataUrl = rawQr ? await fetchGowaQrImageAsDataUrl(ctx, rawQr) : null;
  const effectiveDuration = Math.max(holdSeconds, Number(results.qr_duration || holdSeconds));

  const out: GowaQrOrStatusResult = {
    status: 'QR_READY',
    phone_number: statusCheck.phone,
    qr_link: qrDataUrl,
    qr_duration: effectiveDuration,
  };

  if (qrDataUrl) {
    qrSessionCache.set(gowaDeviceId, {
      result: out,
      expiresAt: Date.now() + effectiveDuration * 1000,
    });
  }

  return out;
}

export async function requestGowaPairingCode(
  ctx: GowaClientContext,
  gowaDeviceId: string,
  phone: string
): Promise<{ pair_code: string }> {
  const cleanPhone = phone.replace(/[^\d]/g, '');
  if (cleanPhone.length < 8 || cleanPhone.length > 16) {
    throw new GowaHttpError('Enter a valid phone number with country code (digits only, e.g. 919876543210).', 400);
  }

  const encodedId = encodeURIComponent(gowaDeviceId);
  await ensureGowaDeviceRegistered(ctx, gowaDeviceId).catch(() => {});

  let resp: Record<string, unknown> | null = null;
  try {
    resp = await requestGowaJson(ctx, `/devices/${encodedId}/login/code`, {
      method: 'POST',
      body: JSON.stringify({ phone: cleanPhone }),
    });
  } catch (err) {
    if (err instanceof GowaHttpError && [400, 404, 405, 422].includes(err.status)) {
      try {
        resp = await requestGowaJson(
          ctx,
          `/devices/${encodedId}/login/code?phone=${encodeURIComponent(cleanPhone)}`,
          { method: 'POST' }
        );
      } catch {
        resp = await requestGowaJson(
          ctx,
          `/app/login-with-code?phone=${encodeURIComponent(cleanPhone)}`,
          {
            method: 'GET',
            headers: { 'X-Device-Id': gowaDeviceId },
          }
        );
      }
    } else {
      throw err;
    }
  }

  const results = (resp?.results && typeof resp.results === 'object' ? resp.results : resp) as Record<
    string,
    unknown
  >;
  const code = String(
    results?.pair_code || results?.pairing_code || results?.code || ''
  ).trim();

  if (!code) {
    throw new GowaHttpError('GOWA did not return a pairing code for this number.', 502);
  }
  return { pair_code: code };
}

export async function logoutAndDeleteGowaDevice(
  ctx: GowaClientContext,
  gowaDeviceId: string
): Promise<void> {
  qrSessionCache.delete(gowaDeviceId);
  const encodedId = encodeURIComponent(gowaDeviceId);
  await requestGowaJson(ctx, `/devices/${encodedId}/logout`, { method: 'POST' }).catch(() =>
    requestGowaJson(ctx, '/app/logout', {
      method: 'GET',
      headers: { 'X-Device-Id': gowaDeviceId },
    }).catch(() => {})
  );
  await requestGowaJson(ctx, `/devices/${encodedId}`, { method: 'DELETE' }).catch(() => {});
}

export async function sendGowaTextMessage(
  ctx: GowaClientContext,
  gowaDeviceId: string,
  phone: string,
  message: string,
  idempotencyKey?: string
): Promise<Record<string, unknown>> {
  const result = await requestGowaJson(ctx, '/send/message', {
    method: 'POST',
    headers: { 'X-Device-Id': gowaDeviceId, ...(idempotencyKey ? {'Idempotency-Key': idempotencyKey} : {}) },
    body: JSON.stringify({ phone, message }),
  });
  gowaSendMessageId(result);
  return result;
}

/** Only signed-event media paths on the operator-configured GOWA origin. */
export async function fetchGowaVoiceAudio(ctx: GowaClientContext, device: string, audioPath: string): Promise<Buffer> {
  if (!validAudioPath(audioPath)) throw new Error('Invalid GOWA media path');
  const fetchFn = ctx.fetchImpl || trackedFetch('gowa_http',process.env.GOWA_TLS_PINS ? pinnedFetch(process.env.GOWA_TLS_PINS.split(',').map(p => p.trim()), process.env.GOWA_TLS_CA_PEM) : fetch);
  const response = await fetchFn(normalizeGowaBaseUrl(ctx.baseUrl) + '/' + audioPath, {
    headers: buildGowaHeaders(ctx.basicAuth, {'X-Device-Id':device}),
    redirect:'error', signal:AbortSignal.timeout(5000),
  });
  if (!response.ok || !response.body || Number(response.headers.get('content-length'))>MAX_VOICE_BYTES) {
    await response.body?.cancel();
    throw new Error('GOWA audio unavailable or too large');
  }
  const reader=response.body.getReader();
  const chunks: Uint8Array[]=[];
  let size=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>MAX_VOICE_BYTES) throw new Error('GOWA audio too large');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(()=>{}); }
  const audio=Buffer.concat(chunks);
  if(audio.subarray(0,4).toString()!=='OggS') throw new Error('Invalid GOWA audio');
  return audio;
}

export async function sendGowaMenu(ctx:GowaClientContext, device:string, phone:string,
  menu:{body:string;buttons:unknown[]}, idempotencyKey:string) {
  const result=await requestGowaJson(ctx,'/send/interactive',{
    method:'POST',headers:{'X-Device-Id':device,'Idempotency-Key':idempotencyKey},
    body:JSON.stringify({phone,body:menu.body,buttons:menu.buttons}),
  });
  gowaSendMessageId(result);
  return result;
}
