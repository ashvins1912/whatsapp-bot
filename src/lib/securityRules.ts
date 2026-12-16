export interface PasswordStrengthResult {
  valid: boolean;
  score: number; // 0-4
  errors: string[];
}

export function validatePasswordStrength(password: string): PasswordStrengthResult {
  const errors: string[] = [];
  if (password.length < 10) {
    errors.push('At least 10 characters');
  }
  if (!/[A-Z]/.test(password)) {
    errors.push('One uppercase letter');
  }
  if (!/[a-z]/.test(password)) {
    errors.push('One lowercase letter');
  }
  if (!/[0-9]/.test(password)) {
    errors.push('One number');
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    errors.push('One special character');
  }

  let score = 0;
  if (password.length >= 10) score++;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
  if (/[0-9]/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;

  return {
    valid: errors.length === 0,
    score,
    errors,
  };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value.trim());
}

export function computeLockoutRemainingSeconds(lockedUntilIso: string | null, nowMs = Date.now()): number {
  if (!lockedUntilIso) return 0;
  const target = new Date(lockedUntilIso).getTime();
  if (!Number.isFinite(target) || target <= nowMs) return 0;
  return Math.ceil((target - nowMs) / 1000);
}

export function shouldUseDbSsl(databaseUrl: string, forceSslEnv?: string): boolean {
  if (forceSslEnv === 'true') return true;
  if (forceSslEnv === 'false') return false;
  if (!databaseUrl) return false;
  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return parsed.searchParams.get('sslmode') === 'require';
    }
    return true;
  } catch {
    return true;
  }
}
