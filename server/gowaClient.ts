import QRCode from 'qrcode';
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
  qr_error?: string | null;
}

export interface GowaDeviceStatusResult {
  status: 'CONNECTED' | 'QR_READY' | 'DISCONNECTED';
  phone_number: string | null;
  unlinked?: boolean;
}

export const MIN_QR_HOLD_SECONDS = 120; // Hold active QR steady for at least 2 minutes

const qrSessionCache = new Map<
  string,
  {
    result: GowaQrOrStatusResult;
    expiresAt: number;
  }
>();

// The v10.5 QR channel has a detached three-minute context. Do not start
// phone pairing on that client while it can still disconnect the session.
const QR_CHANNEL_GUARD_MS = 180_000;
export const PAIRING_REUSE_SECONDS = 120; // Local retry guard, not a provider expiry guarantee.
type PairingResult = { pair_code: string; reuse_seconds: number };
type CodeSession = { phone: string; expiresAt: number; pending?: Promise<PairingResult>; code?: string };
const codeSessions = new Map<string, CodeSession>();
const qrGuards = new Map<string, number>();
const registrations = new Map<string, Promise<void>>();
const qrRequests = new Map<string, Promise<GowaQrOrStatusResult>>();
const deviceKey = (ctx: GowaClientContext, id: string) => JSON.stringify([normalizeGowaBaseUrl(ctx.baseUrl), id]);

function activeCode(key: string): CodeSession | undefined {
  const session = codeSessions.get(key);
  if (session && (session.pending || session.expiresAt > Date.now())) return session;
  codeSessions.delete(key);
}

function prunePairingSessions() {
  for (const key of codeSessions.keys()) activeCode(key);
  for (const [key, expiresAt] of qrGuards) if (expiresAt <= Date.now()) qrGuards.delete(key);
  for (const [key, session] of qrSessionCache) if (session.expiresAt <= Date.now()) qrSessionCache.delete(key);
}

function clearDevicePairing(ctx: GowaClientContext, id: string) {
  const key = deviceKey(ctx, id);
  qrSessionCache.delete(key);
  qrGuards.delete(key);
  if (!codeSessions.get(key)?.pending) codeSessions.delete(key);
}

export function clearGowaQrCache(gowaDeviceId?: string): void {
  for (const map of [qrSessionCache, qrGuards, codeSessions]) {
    for (const key of map.keys()) {
      if (!gowaDeviceId || JSON.parse(key)[1] === gowaDeviceId) map.delete(key);
    }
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

function isInternalOrProxyAssetHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.endsWith('.internal') ||
    host.endsWith('.local') ||
    !host.includes('.')
  ) {
    return true;
  }
  return /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host);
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
    const buildPrefixedUrl = (pathAndQuery: string) => {
      const clean = pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`;
      const pathWithPrefix =
        basePathPrefix && !clean.startsWith(`${basePathPrefix}/`)
          ? `${basePathPrefix}${clean}`
          : clean;
      return `${baseParsed.origin}${pathWithPrefix}`;
    };

    if (trimmed.startsWith('/') || !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
      const rel = trimmed.replace(/^\.\//, '');
      return buildPrefixedUrl(rel);
    }

    const assetParsed = new URL(trimmed);
    const isGowaStaticAssetPath = /\/(?:statics|qrcode)\//i.test(assetParsed.pathname);
    if (isInternalOrProxyAssetHost(assetParsed.hostname) || isGowaStaticAssetPath) {
      return buildPrefixedUrl(`${assetParsed.pathname}${assetParsed.search}`);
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

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (res.ok && contentType.startsWith('image/')) {
    const buf = Buffer.from(await res.arrayBuffer());
    const mime = contentType.split(';')[0].trim();
    return {
      code: 'SUCCESS',
      results: {
        qr_link: `data:${mime};base64,${buf.toString('base64')}`,
      },
    };
  }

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

function parseOptionalBooleanFlag(val: unknown): boolean | undefined {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const clean = val.trim().toLowerCase();
    if (clean === 'true' || clean === '1' || clean === 'yes') return true;
    if (clean === 'false' || clean === '0' || clean === 'no') return false;
  }
  return undefined;
}

function selectGowaStatusObject(
  payload: Record<string, unknown>,
  gowaDeviceId?: string
): Record<string, unknown> | null {
  const rawContainer =
    payload.results !== undefined && payload.results !== null
      ? payload.results
      : payload.data !== undefined && payload.data !== null
        ? payload.data
        : payload;

  if (Array.isArray(rawContainer)) {
    const cleanId = (gowaDeviceId || '').trim().toLowerCase();
    const items = rawContainer.filter(
      (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object')
    );
    if (cleanId) {
      const matched = items.find((item) => {
        const candidate = String(
          item.device_id ?? item.id ?? item.name ?? item.label ?? ''
        )
          .trim()
          .toLowerCase();
        return candidate === cleanId;
      });
      if (matched) return matched;
      return null;
    }
    return items.length === 1 ? items[0] : null;
  }

  return rawContainer && typeof rawContainer === 'object'
    ? (rawContainer as Record<string, unknown>)
    : null;
}

export function extractGowaDeviceStatus(
  payload: Record<string, unknown>,
  fallbackPhone: string | null = null,
  gowaDeviceId?: string
): { connected: boolean; phone: string | null } {
  const results = selectGowaStatusObject(payload, gowaDeviceId);
  if (!results) {
    return { connected: false, phone: fallbackPhone };
  }

  const jidRaw = results.jid || results.device_jid || results.owner_jid || results.device || '';
  const jid = typeof jidRaw === 'string' ? jidRaw.trim() : '';
  const connectedFlag = parseOptionalBooleanFlag(results.is_connected ?? results.connected);
  const loggedInFlag = parseOptionalBooleanFlag(results.is_logged_in ?? results.logged_in);

  const stateRaw = String(
    results.state ?? results.status ?? results.connection_status ?? ''
  )
    .trim()
    .toLowerCase();
  const explicitlyConnectedState = /^(?:connected|logged_in|loggedin|online|open|ready|authenticated|paired)$/.test(
    stateRaw
  );
  const explicitlyDisconnectedState = /^(?:disconnected|logged_out|loggedout|offline|closed|unpaired|qr_ready|connecting|failed)$/.test(
    stateRaw
  );

  // A stored JID alone does not establish a live v10 session.
  const connected =
    typeof connectedFlag === 'boolean' || typeof loggedInFlag === 'boolean'
      ? connectedFlag !== false &&
        loggedInFlag !== false &&
        (connectedFlag === true || loggedInFlag === true)
      : explicitlyConnectedState
        ? true
        : explicitlyDisconnectedState
          ? false
          : Boolean(jid && jid.includes('@'));

  const jidPhone = jid && jid.includes('@') ? jid.split('@')[0].split(':')[0].trim() : '';
  const rawPhoneField =
    typeof results.phone === 'string' && results.phone.trim()
      ? results.phone.trim()
      : typeof results.phone_number === 'string' && results.phone_number.trim()
        ? results.phone_number.trim()
        : '';

  const phone = jidPhone || rawPhoneField || fallbackPhone;

  return { connected, phone };
}

function isExplicitlyUnlinkedPayload(
  payload: Record<string, unknown>,
  gowaDeviceId?: string,
  hasExistingPhone?: boolean
): boolean {
  const results = selectGowaStatusObject(payload, gowaDeviceId);
  if (!results) return false;
  const stateRaw = String(results.state ?? results.status ?? results.connection_status ?? '')
    .trim()
    .toLowerCase();
  if (/^(?:logged_out|loggedout|unpaired|revoked)$/.test(stateRaw)) return true;
  if (/^(?:disconnected|closed)$/.test(stateRaw) && hasExistingPhone) return true;
  const loggedInFlag = parseOptionalBooleanFlag(results.is_logged_in ?? results.logged_in);
  if (loggedInFlag === false && hasExistingPhone) return true;
  return false;
}

function detectImageMimeFromBytes(buf: Buffer): string | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  const headText = buf.subarray(0, 128).toString('utf8').trimStart();
  if (headText.startsWith('<svg') || headText.startsWith('<?xml')) {
    return 'image/svg+xml';
  }
  return null;
}

export function extractRawQrFromPayload(payload: Record<string, unknown>): string {
  for (const topVal of [payload.results, payload.data]) {
    if (typeof topVal === 'string' && topVal.trim()) {
      return topVal.trim();
    }
  }

  const candidates: Array<Record<string, unknown>> = [];
  const pushContainer = (container: unknown) => {
    if (Array.isArray(container)) {
      for (const item of container) {
        if (item && typeof item === 'object') {
          candidates.push(item as Record<string, unknown>);
        }
      }
      return;
    }
    if (container && typeof container === 'object') {
      candidates.push(container as Record<string, unknown>);
    }
  };
  pushContainer(payload.results);
  pushContainer(payload.data);
  candidates.push(payload);

  const keys = [
    'qr_link',
    'qr_image_path',
    'qr_code',
    'qrcode',
    'qr',
    'qr_url',
    'qr_image',
    'qr_data',
    'qr_string',
    'qrLink',
    'qrCode',
    'qrUrl',
    'qrImage',
    'qr_base64',
    'data_url',
    'image_url',
    'image',
    'url',
    'link',
    'code',
  ];
  for (const obj of candidates) {
    for (const k of keys) {
      const val = obj[k];
      if (typeof val === 'string') {
        const clean = val.trim();
        if (!clean) continue;
        if (k === 'code' && /^(?:SUCCESS|OK|ERROR|FAILED)$/i.test(clean)) continue;
        return clean;
      }
      if (val && typeof val === 'object') {
        const nested = val as Record<string, unknown>;
        for (const nk of ['qr_link', 'qr_image_path', 'link', 'url', 'image_url', 'image', 'code']) {
          const nv = nested[nk];
          if (typeof nv === 'string' && nv.trim()) return nv.trim();
        }
      }
    }
  }
  return '';
}

function looksLikeAssetPathOrUrl(value: string): boolean {
  if (/^https?:\/\//i.test(value)) return true;
  if (value.startsWith('/') || value.startsWith('./')) return true;
  if (/(?:^|\/)(?:statics|qrcode|images)\//i.test(value)) return true;
  return /\.(?:png|jpe?g|webp|svg)(?:[?#].*)?$/i.test(value);
}

async function fetchGowaQrImageWithDiagnostic(
  ctx: GowaClientContext,
  rawQrLink: string,
  gowaDeviceId?: string
): Promise<{ dataUrl: string | null; reason?: string }> {
  const trimmed = rawQrLink.trim();
  if (!trimmed) return { dataUrl: null, reason: 'Empty QR value returned by GOWA.' };
  if (/^data:image\/[a-zA-Z0-9.+-]+;base64,/i.test(trimmed)) {
    return { dataUrl: trimmed };
  }

  const compact = trimmed.replace(/\s+/g, '');
  if (/^iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(compact)) {
    return { dataUrl: `data:image/png;base64,${compact}` };
  }
  if (/^\/9j\/[A-Za-z0-9+/=]+$/.test(compact)) {
    return { dataUrl: `data:image/jpeg;base64,${compact}` };
  }

  // Raw WhatsApp pairing token (e.g. "2@..." or "1@..." or non-URL pairing string) -> render QR PNG directly
  if ((/^[12]@/.test(trimmed) || !looksLikeAssetPathOrUrl(trimmed)) && !/\s/.test(trimmed)) {
    try {
      return { dataUrl: await QRCode.toDataURL(trimmed, { width: 280, margin: 2 }) };
    } catch {
      return { dataUrl: null, reason: 'Failed to render raw WhatsApp pairing token into QR image.' };
    }
  }

  const targetUrl = resolveGowaAssetUrl(ctx.baseUrl, trimmed);
  if (!targetUrl) return { dataUrl: null, reason: 'Could not resolve GOWA QR image URL.' };

  let targetOrigin = '';
  let baseOrigin = '';
  let targetPath = '';
  try {
    const parsedTarget = new URL(targetUrl);
    targetOrigin = parsedTarget.origin;
    targetPath = parsedTarget.pathname;
    baseOrigin = new URL(normalizeGowaBaseUrl(ctx.baseUrl)).origin;
  } catch {
    return { dataUrl: null, reason: 'Malformed GOWA QR asset URL.' };
  }

  if (targetOrigin !== baseOrigin) {
    console.warn('GOWA QR asset rejected due to off-origin URL');
    return { dataUrl: null, reason: `GOWA QR asset rejected due to off-origin host (${targetPath}).` };
  }

  const fetchFn =
    ctx.fetchImpl ||
    trackedFetch(
      'gowa_http',
      process.env.GOWA_TLS_PINS
        ? pinnedFetch(
            process.env.GOWA_TLS_PINS.split(',').map((p) => p.trim()),
            process.env.GOWA_TLS_CA_PEM
          )
        : fetch
    );
  const headers: Record<string, string> = {
    Accept: 'image/png,image/*;q=0.8',
  };
  if (ctx.basicAuth?.trim()) {
    headers['Authorization'] = `Basic ${Buffer.from(ctx.basicAuth.trim()).toString('base64')}`;
  }
  if (gowaDeviceId?.trim()) {
    headers['X-Device-Id'] = gowaDeviceId.trim();
  }

  const retryDelaysMs = [0, 250, 500];
  let lastReason = `Failed to fetch GOWA QR image (${targetPath}).`;

  for (let attempt = 0; attempt < retryDelaysMs.length; attempt++) {
    if (retryDelaysMs[attempt] > 0) {
      await new Promise((r) => setTimeout(r, retryDelaysMs[attempt]));
    }
    try {
      const res = await fetchFn(targetUrl, {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        lastReason = `GOWA QR image fetch returned HTTP ${res.status} (${targetPath}).`;
        console.warn(`GOWA QR asset fetch failed with HTTP ${res.status} on ${targetPath}`);
        if ([404, 408, 425, 429].includes(res.status) || res.status >= 500) {
          continue;
        }
        return { dataUrl: null, reason: lastReason };
      }

      const buf = Buffer.from(await res.arrayBuffer());
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const sniffedMime = detectImageMimeFromBytes(buf);
      const effectiveMime = contentType.startsWith('image/')
        ? contentType.split(';')[0].trim()
        : sniffedMime;
      if (!effectiveMime || buf.length === 0) {
        lastReason = `GOWA QR image payload invalid (content-type: ${contentType || 'none'}, bytes: ${buf.length}).`;
        console.warn('GOWA QR asset response was not a valid image payload', {
          contentType,
          bytes: buf.length,
          path: targetPath,
        });
        if (buf.length === 0) continue;
        return { dataUrl: null, reason: lastReason };
      }
      return { dataUrl: `data:${effectiveMime};base64,${buf.toString('base64')}` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'unknown error';
      lastReason = `GOWA QR asset request failed (${msg}).`;
      console.warn('GOWA QR asset conversion failed:', msg);
    }
  }

  return { dataUrl: null, reason: lastReason };
}

export async function ensureGowaDeviceRegistered(
  ctx: GowaClientContext,
  gowaDeviceId: string
): Promise<void> {
  const key = deviceKey(ctx, gowaDeviceId);
  const pending = registrations.get(key);
  if (pending) return pending;
  const path = `/devices/${encodeURIComponent(gowaDeviceId)}`;
  const operation = (async () => {
    // GET device is authoritative for v10.5, including unpaired placeholders.
    try {
      await requestGowaJson(ctx, path);
      return;
    } catch (err) {
      if (!(err instanceof GowaHttpError) || err.status !== 404) throw err;
    }
    try {
      await requestGowaJson(ctx, '/devices', {
        method: 'POST',
        body: JSON.stringify({ device_id: gowaDeviceId }),
      });
    } catch (err) {
      // A concurrent external creator or ambiguous response may have succeeded.
      // Verify that exact slot exists before accepting the error.
      try {
        await requestGowaJson(ctx, path);
        return;
      } catch (lookupErr) {
        if (err instanceof GowaHttpError && [404, 405, 501].includes(err.status)
            && lookupErr instanceof GowaHttpError && [404, 405, 501].includes(lookupErr.status)) return; // legacy QR fallback
        throw err;
      }
    }
  })();
  registrations.set(key, operation);
  try {
    await operation;
  } finally {
    if (registrations.get(key) === operation) registrations.delete(key);
  }
}

export async function checkGowaDeviceStatus(
  ctx: GowaClientContext,
  gowaDeviceId: string,
  currentPhone: string | null = null
): Promise<GowaDeviceStatusResult> {
  const encodedId = encodeURIComponent(gowaDeviceId);

  const hydrateConnectedPhone = async (knownPhone: string | null): Promise<string | null> => {
    if (knownPhone) return knownPhone;
    try {
      const devResp = await requestGowaJson(ctx, `/devices/${encodedId}`, { method: 'GET' });
      const devParsed = extractGowaDeviceStatus(devResp, null, gowaDeviceId);
      if (devParsed.phone) return devParsed.phone;
    } catch {
      // Best-effort lookup only
    }
    try {
      const appResp = await requestGowaJson(ctx, '/app/devices', {
        method: 'GET',
        headers: { 'X-Device-Id': gowaDeviceId },
      });
      const appParsed = extractGowaDeviceStatus(appResp, null, gowaDeviceId);
      if (appParsed.phone) return appParsed.phone;
    } catch {
      // Best-effort lookup only
    }
    return null;
  };

  let sawDeviceNotFound = false;
  const key = deviceKey(ctx, gowaDeviceId);
  const isActivelyPairing = Boolean(activeCode(key) || qrSessionCache.has(key));

  const toOfflineResult = (
    payload: Record<string, unknown>,
    parsed: { phone: string | null }
  ): GowaDeviceStatusResult => {
    const shouldUnlink =
      !isActivelyPairing &&
      isExplicitlyUnlinkedPayload(payload, gowaDeviceId, Boolean(currentPhone));
    if (shouldUnlink) {
      clearGowaQrCache(gowaDeviceId);
      clearDevicePairing(ctx, gowaDeviceId);
      return { status: 'DISCONNECTED', phone_number: null, unlinked: true };
    }
    return { status: 'QR_READY', phone_number: parsed.phone };
  };

  try {
    const statusResp = await requestGowaJson(ctx, `/devices/${encodedId}/status`, { method: 'GET' });
    const parsed = extractGowaDeviceStatus(statusResp, currentPhone, gowaDeviceId);
    if (parsed.connected) {
      clearDevicePairing(ctx, gowaDeviceId);
      const hydratedPhone = await hydrateConnectedPhone(parsed.phone);
      return { status: 'CONNECTED', phone_number: hydratedPhone };
    }
    return toOfflineResult(statusResp, parsed);
  } catch (err) {
    if (!(err instanceof GowaHttpError) || ![400, 404, 405, 501].includes(err.status)) {
      throw err;
    }
    if (err.status === 404) sawDeviceNotFound = true;
  }

  // Fallback for GOWA builds exposing GET /devices/:device_id or GET /app/devices
  try {
    const devResp = await requestGowaJson(ctx, `/devices/${encodedId}`, { method: 'GET' });
    const parsed = extractGowaDeviceStatus(devResp, currentPhone, gowaDeviceId);
    if (parsed.connected) {
      clearDevicePairing(ctx, gowaDeviceId);
      return { status: 'CONNECTED', phone_number: parsed.phone };
    }
    return toOfflineResult(devResp, parsed);
  } catch (err) {
    if (!(err instanceof GowaHttpError) || ![400, 404, 405, 501].includes(err.status)) {
      throw err;
    }
    if (err.status === 404) sawDeviceNotFound = true;
  }

  try {
    const appResp = await requestGowaJson(ctx, '/app/devices', {
      method: 'GET',
      headers: { 'X-Device-Id': gowaDeviceId },
    });
    const parsed = extractGowaDeviceStatus(appResp, currentPhone, gowaDeviceId);
    if (parsed.connected) {
      clearDevicePairing(ctx, gowaDeviceId);
      return { status: 'CONNECTED', phone_number: parsed.phone };
    }
    // If GOWA returned a device list without this previously-linked deviceId, treat as unlinked
    const selected = selectGowaStatusObject(appResp, gowaDeviceId);
    if (!selected && sawDeviceNotFound && currentPhone && !isActivelyPairing) {
      clearGowaQrCache(gowaDeviceId);
      clearDevicePairing(ctx, gowaDeviceId);
      return { status: 'DISCONNECTED', phone_number: null, unlinked: true };
    }
    return toOfflineResult(appResp, parsed);
  } catch (err) {
    if (err instanceof GowaHttpError && [400, 404, 405, 501].includes(err.status)) {
      if ((err.status === 404 || sawDeviceNotFound) && currentPhone && !isActivelyPairing) {
        clearGowaQrCache(gowaDeviceId);
        clearDevicePairing(ctx, gowaDeviceId);
        return { status: 'DISCONNECTED', phone_number: null, unlinked: true };
      }
      return { status: 'QR_READY', phone_number: currentPhone };
    }
    throw err;
  }
}

export async function fetchGowaQrOrStatus(
  ctx: GowaClientContext,
  gowaDeviceId: string,
  currentPhone: string | null = null,
  options: { forceRefresh?: boolean; minHoldSeconds?: number } = {}
): Promise<GowaQrOrStatusResult> {
  prunePairingSessions();
  const key = deviceKey(ctx, gowaDeviceId);
  if (activeCode(key)) {
    const status = await checkGowaDeviceStatus(ctx, gowaDeviceId, currentPhone);
    if (status.status === 'CONNECTED') {
      return { ...status, status: 'CONNECTED', qr_link: null, qr_duration: 0 };
    }
    throw new GowaHttpError('Phone-code pairing is active. Finish linking or wait for the retry window before requesting a QR code.', 409);
  }
  const pending = qrRequests.get(key);
  if (pending) return pending;
  const operation = fetchGowaQrOrStatusInternal(ctx, gowaDeviceId, currentPhone, options);
  qrRequests.set(key, operation);
  try {
    return await operation;
  } finally {
    if (qrRequests.get(key) === operation) {
      qrRequests.delete(key);
    }
  }
}

async function fetchGowaQrOrStatusInternal(
  ctx: GowaClientContext,
  gowaDeviceId: string,
  currentPhone: string | null,
  options: { forceRefresh?: boolean; minHoldSeconds?: number }
): Promise<GowaQrOrStatusResult> {
  const key = deviceKey(ctx, gowaDeviceId);
  const encodedId = encodeURIComponent(gowaDeviceId);
  const holdSeconds = Math.max(MIN_QR_HOLD_SECONDS, options.minHoldSeconds || MIN_QR_HOLD_SECONDS);

  // 1. Always check device connection status first without regenerating QR
  const statusRes = await checkGowaDeviceStatus(ctx, gowaDeviceId, currentPhone);
  if (statusRes.status === 'CONNECTED') {
    clearDevicePairing(ctx, gowaDeviceId);
    return {
      status: 'CONNECTED',
      phone_number: statusRes.phone_number,
      qr_link: null,
      qr_duration: 0,
    };
  }

  // 2. Keep active QR steady for at least 2 minutes so frequent modal mounts/polls never cancel handshake
  const cached = qrSessionCache.get(key);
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

  const tryLoginV10 = async (): Promise<Record<string, unknown>> => {
    qrGuards.set(key, Date.now() + QR_CHANNEL_GUARD_MS + 10_000);
    return requestGowaJson(ctx, `/devices/${encodedId}/login`, { method: 'GET' });
  };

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
        if (recheck.status !== 'CONNECTED') {
          throw new GowaHttpError('GOWA reports a saved login but the device is not connected yet. Wait for the status check.', 409);
        }
        clearDevicePairing(ctx, gowaDeviceId);
        return {
          status: 'CONNECTED',
          phone_number: recheck.phone_number,
          qr_link: null,
          qr_duration: 0,
        };
      }

      if (err.status === 404 || err.status === 405 || err.status === 501) {
        await ensureGowaDeviceRegistered(ctx, gowaDeviceId);
        try {
          loginResp = await tryLoginV10();
          lastError = null;
        } catch (retryErr) {
          lastError = retryErr;
          if (retryErr instanceof GowaHttpError && [404, 405, 501].includes(retryErr.status)) {
            qrGuards.set(key, Date.now() + QR_CHANNEL_GUARD_MS + 10_000);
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

  const getResults = (resp: Record<string, unknown>) =>
    (resp.results && typeof resp.results === 'object'
      ? resp.results
      : resp.data && typeof resp.data === 'object'
        ? resp.data
        : resp) as Record<string, unknown>;

  let results = getResults(loginResp);

  const statusCheck = extractGowaDeviceStatus(loginResp, currentPhone);
  if (statusCheck.connected) {
    clearDevicePairing(ctx, gowaDeviceId);
    return {
      status: 'CONNECTED',
      phone_number: statusCheck.phone,
      qr_link: null,
      qr_duration: 0,
    };
  }

  let rawQr = extractRawQrFromPayload(loginResp);
  for (const delayMs of [400, 700, 1000]) {
    if (rawQr) break;
    // Cold device slots can briefly return empty results before emitting the QR path.
    await new Promise((r) => setTimeout(r, delayMs));
    try {
      const retryResp = await tryLoginV10();
      const retryStatus = extractGowaDeviceStatus(retryResp, currentPhone, gowaDeviceId);
      if (retryStatus.connected) {
        clearDevicePairing(ctx, gowaDeviceId);
        return {
          status: 'CONNECTED',
          phone_number: retryStatus.phone,
          qr_link: null,
          qr_duration: 0,
        };
      }
      const retryQr = extractRawQrFromPayload(retryResp);
      if (retryQr) {
        loginResp = retryResp;
        results = getResults(retryResp);
        rawQr = retryQr;
        break;
      }
      results = getResults(retryResp);
    } catch {
      // Ignore transient retry error and continue polling / fallbacks
    }
  }

  if (!rawQr) {
    try {
      const legacyResp = await requestGowaJson(ctx, '/app/login', {
        method: 'GET',
        headers: { 'X-Device-Id': gowaDeviceId },
      });
      const legacyStatus = extractGowaDeviceStatus(legacyResp, currentPhone, gowaDeviceId);
      if (legacyStatus.connected) {
        clearDevicePairing(ctx, gowaDeviceId);
        return {
          status: 'CONNECTED',
          phone_number: legacyStatus.phone,
          qr_link: null,
          qr_duration: 0,
        };
      }
      const legacyQr = extractRawQrFromPayload(legacyResp);
      if (legacyQr) {
        loginResp = legacyResp;
        results = getResults(legacyResp);
        rawQr = legacyQr;
      }
    } catch {
      // No legacy endpoint available
    }
  }

  let qrError: string | null = null;
  if (!rawQr) {
    const keys = Object.keys(results);
    qrError = `GOWA /login returned no QR field (keys: ${keys.length ? keys.join(', ') : 'none'}).`;
    console.warn('GOWA login response did not contain QR fields', { gowaDeviceId, keys });
  }

  const assetResult = rawQr
    ? await fetchGowaQrImageWithDiagnostic(ctx, rawQr, gowaDeviceId)
    : { dataUrl: null, reason: qrError || undefined };
  const qrDataUrl = assetResult.dataUrl;
  if (!qrDataUrl && !qrError) {
    qrError = assetResult.reason || 'Could not convert GOWA QR payload into an image.';
  }
  const effectiveDuration = Math.max(holdSeconds, Number(results.qr_duration || holdSeconds));

  const out: GowaQrOrStatusResult = {
    status: 'QR_READY',
    phone_number: statusCheck.phone,
    qr_link: qrDataUrl,
    qr_duration: effectiveDuration,
    ...(qrDataUrl ? {} : { qr_error: qrError }),
  };

  if (qrDataUrl) {
    qrSessionCache.set(key, {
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
): Promise<PairingResult> {
  const cleanPhone = phone.replace(/[^\d]/g, '');
  if (cleanPhone.length < 8 || cleanPhone.length > 15) {
    throw new GowaHttpError('Enter a valid phone number with country code (digits only, e.g. 919876543210).', 400);
  }

  prunePairingSessions();
  const key = deviceKey(ctx, gowaDeviceId);
  if (qrRequests.has(key) || (qrGuards.get(key) || 0) > Date.now()) {
    throw new GowaHttpError('QR pairing is active. Close the QR view and allow about 3 minutes after its last refresh before requesting a phone code.', 409);
  }

  const cached = activeCode(key);
  if (cached) {
    if (cached.phone !== cleanPhone) {
      throw new GowaHttpError('A pairing request for a different phone is active. Wait before requesting another code.', 409);
    }
    if (cached.pending) return cached.pending;
    const status = await requestGowaJson(ctx, `/devices/${encodeURIComponent(gowaDeviceId)}/status`);
    if (extractGowaDeviceStatus(status).connected) {
      clearDevicePairing(ctx, gowaDeviceId);
      throw new GowaHttpError('This device is already linked.', 409);
    }
    if (codeSessions.get(key) !== cached || cached.expiresAt <= Date.now()) {
      return requestGowaPairingCode(ctx, gowaDeviceId, cleanPhone);
    }
    if (cached.code) {
      return { pair_code: cached.code, reuse_seconds: Math.ceil((cached.expiresAt - Date.now()) / 1000) };
    }
    throw new GowaHttpError('The previous pairing request may still be active. Wait before generating another code.', 409);
  }

  const session: CodeSession = { phone: cleanPhone, expiresAt: Infinity };
  codeSessions.set(key, session);
  let attempted = false;
  const operation = (async (): Promise<PairingResult> => {
    await ensureGowaDeviceRegistered(ctx, gowaDeviceId);
    const status = await requestGowaJson(ctx, `/devices/${encodeURIComponent(gowaDeviceId)}/status`);
    if (extractGowaDeviceStatus(status).connected) {
      clearDevicePairing(ctx, gowaDeviceId);
      throw new GowaHttpError('This device is already linked.', 409);
    }
    const encodedId = encodeURIComponent(gowaDeviceId);
    // v10.5 accepts JSON. Do not retry protocol/validation errors or an
    // ambiguous timeout by starting another handshake or leaking phone in a URL.
    attempted = true;
    const resp = await requestGowaJson(ctx, `/devices/${encodedId}/login/code`, {
      method: 'POST',
      body: JSON.stringify({ phone: cleanPhone }),
    });
    const results = (resp.results && typeof resp.results === 'object' ? resp.results : resp) as Record<string, unknown>;
    const code = String(results.pair_code || results.pairing_code || '').trim();
    if (!/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/i.test(code)) throw new GowaHttpError('GOWA did not return a pairing code for this number.', 502);
    session.code = code;
    return { pair_code: code, reuse_seconds: PAIRING_REUSE_SECONDS };
  })();
  session.pending = operation;
  try {
    return await operation;
  } finally {
    session.pending = undefined;
    if (attempted && codeSessions.get(key) === session) {
      session.expiresAt = Date.now() + PAIRING_REUSE_SECONDS * 1000;
      const timer = setTimeout(() => {
        if (codeSessions.get(key) === session) codeSessions.delete(key);
      }, PAIRING_REUSE_SECONDS * 1000);
      timer.unref();
    } else if (codeSessions.get(key) === session) {
      codeSessions.delete(key);
    }
  }
}

export async function logoutAndDeleteGowaDevice(
  ctx: GowaClientContext,
  gowaDeviceId: string
): Promise<void> {
  clearDevicePairing(ctx, gowaDeviceId);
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

export async function sendGowaImageMessage(
  ctx: GowaClientContext,
  gowaDeviceId: string,
  phone: string,
  imageDataUrlOrUrl: string,
  caption = '',
  idempotencyKey?: string
): Promise<Record<string, unknown>> {
  const trimmedImage = String(imageDataUrlOrUrl || '').trim();
  const baseUrl = normalizeGowaBaseUrl(ctx.baseUrl);
  const fetchFn =
    ctx.fetchImpl ||
    trackedFetch(
      'gowa_http',
      process.env.GOWA_TLS_PINS
        ? pinnedFetch(
            process.env.GOWA_TLS_PINS.split(',').map((p) => p.trim()),
            process.env.GOWA_TLS_CA_PEM
          )
        : fetch
    );

  const compactDataCandidate = trimmedImage.replace(/\s+/g, '');
  const dataMatch = /^data:(image\/(?:png|jpeg|jpg|webp))(?:;[^;,]+)*;base64,([A-Za-z0-9+/=]+)$/i.exec(
    compactDataCandidate
  );

  const headers: Record<string, string> = {
    'X-Device-Id': gowaDeviceId,
    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
  };
  if (ctx.basicAuth?.trim()) {
    headers['Authorization'] = `Basic ${Buffer.from(ctx.basicAuth.trim()).toString('base64')}`;
  }

  let body: BodyInit;
  if (dataMatch) {
    const rawMime = dataMatch[1].toLowerCase();
    const mime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
    const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    const bytes = Buffer.from(dataMatch[2], 'base64');
    const form = new FormData();
    form.append('phone', phone);
    if (caption.trim()) {
      form.append('caption', caption.trim().slice(0, 1024));
    }
    form.append('compress', 'false');
    form.append('image', new Blob([bytes], { type: mime }), `payment-qr.${ext}`);
    body = form;
  } else if (/^https:\/\//i.test(trimmedImage)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({
      phone,
      caption: caption.trim().slice(0, 1024),
      image_url: trimmedImage,
      compress: false,
    });
  } else {
    throw new GowaHttpError('Invalid QR image payload for WhatsApp dispatch', 400);
  }

  const res = await fetchFn(`${baseUrl}/send/image`, {
    method: 'POST',
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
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

  gowaSendMessageId(json);
  return json;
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

/** The pinned GOWA validates native-flow requests before dispatch. Only its
 * explicit validation error is safe to downgrade; a timeout or ambiguous
 * acknowledgement stays in REVIEW and is never resent. */
export async function sendGowaPresentedReply(ctx:GowaClientContext,device:string,phone:string,
  presentation:{body:string;buttons:unknown[];image_data_url?:string;image_caption?:string},idempotencyKey:string) {
  if (presentation.image_data_url) {
    try {
      const imageResult = await sendGowaImageMessage(
        ctx,
        device,
        phone,
        presentation.image_data_url,
        presentation.image_caption || (presentation.buttons.length === 0 ? presentation.body : 'Scan QR code to pay'),
        `${idempotencyKey}:qr`
      );
      if (!presentation.buttons.length && !presentation.image_caption) {
        return imageResult;
      }
    } catch (error) {
      if (!(error instanceof GowaHttpError && (error.status===400 || error.status===404 || error.status===405 || error.status===501))) {
        throw error;
      }
      console.warn(`GOWA /send/image failed (${error.status}), falling back to text/buttons`);
    }
  }
  if(presentation.buttons.length){
    try {return await sendGowaMenu(ctx,device,phone,presentation,idempotencyKey);}
    catch(error){
      if(!(error instanceof GowaHttpError && (error.status===400 || error.status===404 || error.status===405 || error.status===501)))throw error;
      console.warn(`GOWA /send/interactive failed (${error.status}), falling back to text`);
    }
  }
  return sendGowaTextMessage(ctx,device,phone,presentation.body,idempotencyKey);
}
