import jwt from 'jsonwebtoken';

export interface SupabaseServerConfig {
  enabled: boolean;
  url: string;
  anonKey: string;
  jwtSecret: string;
}

export interface VerifiedSupabaseIdentity {
  uid: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

export function isValidSupabaseUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:') return true;
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === 'http:' &&
      (host === 'localhost' || host === '127.0.0.1' || host === 'host.docker.internal')
    );
  } catch {
    return false;
  }
}

export function getSupabaseServerConfig(env: NodeJS.ProcessEnv = process.env): SupabaseServerConfig {
  const url = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = String(env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim();
  const jwtSecret = String(env.SUPABASE_JWT_SECRET || '').trim();

  const validUrl = isValidSupabaseUrl(url) ? url : '';
  const enabled = Boolean(validUrl && anonKey);

  return {
    enabled,
    url: validUrl,
    anonKey,
    jwtSecret,
  };
}

function decodeJwtAlgorithm(token: string): string | null {
  try {
    const headerPart = token.split('.')[0];
    if (!headerPart) return null;
    const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8')) as {
      alg?: string;
    };
    return typeof header.alg === 'string' ? header.alg : null;
  } catch {
    return null;
  }
}

export async function verifySupabaseAccessToken(
  accessToken: string,
  config: SupabaseServerConfig = getSupabaseServerConfig()
): Promise<VerifiedSupabaseIdentity> {
  const token = accessToken.trim();
  if (!token || !config.enabled) {
    throw new Error('SUPABASE_NOT_CONFIGURED');
  }

  // Fast path: local HS256 JWT verification when SUPABASE_JWT_SECRET is provided
  if (config.jwtSecret && decodeJwtAlgorithm(token) === 'HS256') {
    const payload = jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256'],
      audience: 'authenticated',
    }) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      user_metadata?: { full_name?: string; name?: string; email_verified?: boolean };
      email_confirmed_at?: string | null;
    };

    const uid = String(payload.sub || '').trim();
    const email = String(payload.email || '')
      .trim()
      .toLowerCase();
    if (!uid || !email) {
      throw new Error('INVALID_SUPABASE_TOKEN');
    }

    const metaName =
      payload.user_metadata?.full_name || payload.user_metadata?.name || email.split('@')[0];
    return {
      uid,
      email,
      name: String(metaName || 'Workspace User').slice(0, 120),
      emailVerified: Boolean(
        payload.email_confirmed_at || payload.email_verified || payload.user_metadata?.email_verified
      ),
    };
  }

  // Universal path: verify token against Supabase Auth REST API (works for ES256/RS256/HS256)
  const resp = await fetch(`${config.url}/auth/v1/user`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: config.anonKey,
    },
    signal: AbortSignal.timeout(8000),
  });

  if (!resp.ok) {
    throw new Error('INVALID_SUPABASE_TOKEN');
  }

  const user = (await resp.json()) as {
    id?: string;
    email?: string;
    email_confirmed_at?: string | null;
    confirmed_at?: string | null;
    user_metadata?: { full_name?: string; name?: string };
  };

  const uid = String(user.id || '').trim();
  const email = String(user.email || '')
    .trim()
    .toLowerCase();
  if (!uid || !email) {
    throw new Error('INVALID_SUPABASE_TOKEN');
  }

  const metaName = user.user_metadata?.full_name || user.user_metadata?.name || email.split('@')[0];
  return {
    uid,
    email,
    name: String(metaName || 'Workspace User').slice(0, 120),
    emailVerified: Boolean(user.email_confirmed_at || user.confirmed_at),
  };
}
