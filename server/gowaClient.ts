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
  const fetchFn = ctx.fetchImpl || (process.env.GOWA_TLS_PINS ? pinnedFetch(process.env.GOWA_TLS_PINS.split(',').map(p => p.trim()), process.env.GOWA_TLS_CA_PEM) : fetch);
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
  const connected = Boolean(
    results.is_connected ||
      results.is_logged_in ||
      results.connected ||
      results.logged_in ||
      (jid && jid.includes('@'))
  );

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

  const fetchFn = ctx.fetchImpl || (process.env.GOWA_TLS_PINS ? pinnedFetch(process.env.GOWA_TLS_PINS.split(',').map(p => p.trim()), process.env.GOWA_TLS_CA_PEM) : fetch);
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
      // Ignore already-exists conflicts or legacy GOWA (< v10) without /devices endpoint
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

export async function fetchGowaQrOrStatus(
  ctx: GowaClientContext,
  gowaDeviceId: string,
  currentPhone: string | null = null
): Promise<GowaQrOrStatusResult> {
  const encodedId = encodeURIComponent(gowaDeviceId);

  // 1. Check Fiber GOWA v10+ device status endpoint first so already-linked sessions do not error on /login
  try {
    const statusResp = await requestGowaJson(ctx, `/devices/${encodedId}/status`, { method: 'GET' });
    const parsed = extractGowaDeviceStatus(statusResp, currentPhone);
    if (parsed.connected) {
      return {
        status: 'CONNECTED',
        phone_number: parsed.phone,
        qr_link: null,
        qr_duration: 0,
      };
    }
  } catch (err) {
    if (!(err instanceof GowaHttpError) || ![400, 404, 405, 501].includes(err.status)) {
      throw err;
    }
  }

  // 2. Request QR login via GOWA v10+ (/devices/:device_id/login) with auto-register & legacy fallback (/app/login)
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
        const recheck = await requestGowaJson(ctx, `/devices/${encodedId}`, { method: 'GET' }).catch(
          () => ({})
        );
        const parsed = extractGowaDeviceStatus(recheck, currentPhone);
        return {
          status: 'CONNECTED',
          phone_number: parsed.phone,
          qr_link: null,
          qr_duration: 0,
        };
      }

      if (err.status === 404 || err.status === 405 || err.status === 501) {
        // Attempt registering the device slot on GOWA v10+ in case GOWA restarted/reset, then retry /devices/:id/login
        await ensureGowaDeviceRegistered(ctx, gowaDeviceId).catch(() => {});
        try {
          loginResp = await tryLoginV10();
          lastError = null;
        } catch (retryErr) {
          lastError = retryErr;
          if (
            retryErr instanceof GowaHttpError &&
            [404, 405, 501].includes(retryErr.status)
          ) {
            // Fallback for older Fiber GOWA (< v10) which uses GET /app/login + X-Device-Id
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
    return {
      status: 'CONNECTED',
      phone_number: statusCheck.phone,
      qr_link: null,
      qr_duration: 0,
    };
  }

  const rawQr = String(results.qr_link || results.qr_code || results.qr || '').trim();
  const qrDataUrl = rawQr ? await fetchGowaQrImageAsDataUrl(ctx, rawQr) : null;

  return {
    status: 'QR_READY',
    phone_number: statusCheck.phone,
    qr_link: qrDataUrl,
    qr_duration: Number(results.qr_duration || 30),
  };
}

export async function logoutAndDeleteGowaDevice(
  ctx: GowaClientContext,
  gowaDeviceId: string
): Promise<void> {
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
  message: string
): Promise<Record<string, unknown>> {
  return requestGowaJson(ctx, '/send/message', {
    method: 'POST',
    headers: { 'X-Device-Id': gowaDeviceId },
    body: JSON.stringify({ phone, message }),
  });
}
