import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { shouldUseDbSsl } from '../src/lib/securityRules';

export type DbSslSecurityLevel = 'auto' | 'verify-full' | 'verify-ca' | 'require' | 'disable';

export interface ParsedCertSummary {
  subject: string;
  issuer: string;
  valid_from: string;
  valid_to: string;
  is_expired: boolean;
  is_ca: boolean;
  fingerprint256: string;
  serial_number: string;
}

export interface StoredDbCertificate {
  filename: string;
  source: 'uploaded' | 'folder' | 'env_path' | 'env_pem';
  removable: boolean;
  pem: string;
  certs: ParsedCertSummary[];
}

export interface DbSslPolicyConfig {
  security_level: DbSslSecurityLevel;
  updated_at?: string;
}

export interface EffectiveDbSslState {
  security_level: DbSslSecurityLevel;
  effective_mode: 'verify-full' | 'verify-ca' | 'require' | 'disabled';
  ssl_enabled: boolean;
  reject_unauthorized: boolean;
  verify_hostname: boolean;
  ca_bundle_pem: string | undefined;
  cert_count: number;
  certificates: Array<Omit<StoredDbCertificate, 'pem'>>;
  certs_dir: string;
  dropin_dir: string;
}

const VALID_CERT_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.(crt|pem|cer)$/i;
const PRIVATE_KEY_RE = /-----BEGIN\s+(?:[A-Z0-9 ]*\s+)?PRIVATE\s+KEY-----/i;
const PEM_CERT_BLOCK_RE = /-----BEGIN CERTIFICATE-----[\r\n]+[\s\S]*?-----END CERTIFICATE-----/g;
const MAX_CERT_BYTES = 256 * 1024;

export function isValidDbSslLevel(value: unknown): value is DbSslSecurityLevel {
  return (
    value === 'auto' ||
    value === 'verify-full' ||
    value === 'verify-ca' ||
    value === 'require' ||
    value === 'disable'
  );
}

/**
 * Resolves the writable managed certificate folder (default: .data/certs or DATABASE_CERTS_DIR).
 */
export function resolveManagedCertsDir(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): string {
  const configured = (env.DATABASE_CERTS_DIR || '').trim();
  if (configured) {
    return path.resolve(cwd, configured);
  }
  return path.resolve(cwd, '.data', 'certs');
}

/**
 * Resolves the optional admin drop-in folder at project root (<cwd>/certs) for manual placement.
 */
export function resolveDropinCertsDir(cwd = process.cwd()): string {
  return path.resolve(cwd, 'certs');
}

export function sanitizeCertFilename(rawName: string): string {
  const trimmed = String(rawName || '').trim();
  if (!trimmed) {
    throw new Error('Certificate filename is required.');
  }
  if (/[/\\]|\.\./.test(trimmed)) {
    throw new Error('Invalid certificate filename. Path separators and ".." are not allowed.');
  }
  const base = trimmed.replace(/\s+/g, '-');
  const hasAnyExt = /\.[A-Za-z0-9]{1,10}$/.test(base);
  const withExt = hasAnyExt ? base : `${base}.crt`;
  const cleaned = withExt.replace(/[^A-Za-z0-9._-]/g, '-');
  if (!VALID_CERT_FILENAME_RE.test(cleaned)) {
    throw new Error(
      'Invalid certificate filename. Use letters, numbers, dots, underscores, or hyphens ending in .crt, .pem, or .cer.'
    );
  }
  return cleaned;
}

export function resolveConfinedCertPath(baseDir: string, filename: string): string {
  const safeName = sanitizeCertFilename(filename);
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, safeName);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid certificate storage path.');
  }
  return resolvedTarget;
}

function derBufferToPem(der: Buffer): string {
  const b64 = der.toString('base64');
  const lines = b64.match(/.{1,64}/g) || [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

/**
 * Parses and strictly validates one or more X.509 certificates (PEM bundle or DER buffer).
 * Rejects private keys and malformed payloads.
 */
export function parseAndValidateCertificateInput(input: Buffer | string): {
  normalizedPem: string;
  certs: ParsedCertSummary[];
} {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  if (!buf || buf.length === 0) {
    throw new Error('Certificate content is empty.');
  }
  if (buf.length > MAX_CERT_BYTES) {
    throw new Error('Certificate file exceeds maximum allowed size (256 KB).');
  }

  const text = buf.toString('utf8');
  if (PRIVATE_KEY_RE.test(text)) {
    throw new Error(
      'Private keys are not permitted here. Upload only the public CA or server certificate (.crt / .pem).'
    );
  }

  const pemBlocks = text.match(PEM_CERT_BLOCK_RE) || [];
  const candidatePems: string[] = [];

  if (pemBlocks.length > 0) {
    for (const block of pemBlocks) {
      candidatePems.push(block.replace(/\r\n/g, '\n').trim() + '\n');
    }
  } else {
    // Attempt binary DER certificate conversion when no PEM armor headers are present
    try {
      const derCert = new crypto.X509Certificate(buf);
      candidatePems.push(derBufferToPem(derCert.raw));
    } catch {
      throw new Error(
        'Could not parse a valid X.509 certificate. Provide a PEM (.crt / .pem) or DER (.cer / .crt) certificate.'
      );
    }
  }

  const certs: ParsedCertSummary[] = [];
  const verifiedBlocks: string[] = [];

  for (const pemBlock of candidatePems) {
    try {
      const x509 = new crypto.X509Certificate(pemBlock);
      const validToMs = Date.parse(x509.validTo);
      certs.push({
        subject: x509.subject.replace(/\r?\n/g, ', ').trim() || 'Unknown Subject',
        issuer: x509.issuer.replace(/\r?\n/g, ', ').trim() || 'Unknown Issuer',
        valid_from: new Date(x509.validFrom).toISOString(),
        valid_to: new Date(x509.validTo).toISOString(),
        is_expired: Number.isFinite(validToMs) ? validToMs < Date.now() : false,
        is_ca: Boolean(x509.ca),
        fingerprint256: x509.fingerprint256,
        serial_number: x509.serialNumber,
      });
      verifiedBlocks.push(pemBlock.trim());
    } catch {
      throw new Error('One or more certificate blocks inside the file are corrupted or invalid X.509.');
    }
  }

  return {
    normalizedPem: verifiedBlocks.join('\n') + '\n',
    certs,
  };
}

function readPolicyFile(certsDir: string): DbSslPolicyConfig | null {
  const policyPath = path.join(certsDir, 'db-ssl-policy.json');
  if (!fs.existsSync(policyPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(policyPath, 'utf8')) as Partial<DbSslPolicyConfig>;
    if (isValidDbSslLevel(raw.security_level)) {
      return {
        security_level: raw.security_level,
        updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : undefined,
      };
    }
  } catch {
    // Ignore malformed policy file and fall back cleanly
  }
  return null;
}

export function saveDbSslPolicy(
  securityLevel: DbSslSecurityLevel,
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd()
): DbSslPolicyConfig {
  if (!isValidDbSslLevel(securityLevel)) {
    throw new Error('Unsupported DB SSL security level.');
  }
  const certsDir = resolveManagedCertsDir(env, cwd);
  fs.mkdirSync(certsDir, { recursive: true });
  const policyPath = path.join(certsDir, 'db-ssl-policy.json');
  const payload: DbSslPolicyConfig = {
    security_level: securityLevel,
    updated_at: new Date().toISOString(),
  };
  fs.writeFileSync(policyPath, JSON.stringify(payload, null, 2) + '\n', { mode: 0o600 });
  return payload;
}

export function saveManagedDbCertificate(
  filename: string,
  content: Buffer | string,
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd()
): StoredDbCertificate {
  const certsDir = resolveManagedCertsDir(env, cwd);
  fs.mkdirSync(certsDir, { recursive: true });
  const targetPath = resolveConfinedCertPath(certsDir, filename);
  const parsed = parseAndValidateCertificateInput(content);
  fs.writeFileSync(targetPath, parsed.normalizedPem, { mode: 0o644 });

  return {
    filename: path.basename(targetPath),
    source: 'uploaded',
    removable: true,
    pem: parsed.normalizedPem,
    certs: parsed.certs,
  };
}

export function deleteManagedDbCertificate(
  filename: string,
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd()
): boolean {
  const certsDir = resolveManagedCertsDir(env, cwd);
  const targetPath = resolveConfinedCertPath(certsDir, filename);
  if (!fs.existsSync(targetPath)) return false;
  fs.unlinkSync(targetPath);
  return true;
}

function scanDirectoryForCerts(
  dirPath: string,
  source: 'uploaded' | 'folder' | 'env_path',
  removable: boolean
): StoredDbCertificate[] {
  if (!dirPath || !fs.existsSync(dirPath)) return [];
  let stat: fs.Stats;
  try {
    stat = fs.statSync(dirPath);
  } catch {
    return [];
  }

  if (stat.isFile()) {
    if (!/\.(crt|pem|cer)$/i.test(dirPath)) return [];
    try {
      const raw = fs.readFileSync(dirPath);
      const parsed = parseAndValidateCertificateInput(raw);
      return [
        {
          filename: path.basename(dirPath),
          source,
          removable,
          pem: parsed.normalizedPem,
          certs: parsed.certs,
        },
      ];
    } catch {
      return [];
    }
  }

  if (!stat.isDirectory()) return [];

  const out: StoredDbCertificate[] = [];
  const entries = fs.readdirSync(dirPath).sort((a, b) => a.localeCompare(b));
  for (const entry of entries) {
    if (!/\.(crt|pem|cer)$/i.test(entry)) continue;
    const full = path.join(dirPath, entry);
    try {
      if (!fs.statSync(full).isFile()) continue;
      const raw = fs.readFileSync(full);
      const parsed = parseAndValidateCertificateInput(raw);
      out.push({
        filename: entry,
        source,
        removable,
        pem: parsed.normalizedPem,
        certs: parsed.certs,
      });
    } catch {
      // Skip invalid or private-key files silently during directory discovery
    }
  }
  return out;
}

/**
 * Loads all validated CA certificates from:
 *  1) Managed folder (.data/certs or DATABASE_CERTS_DIR) — admin uploads or placed files
 *  2) Root drop-in folder (<cwd>/certs) — admin manual placement
 *  3) DATABASE_CA_CERT_PATH (file or directory) & DATABASE_CA_CERT_PEM env vars
 */
export function resolveEffectiveDbSslState(
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd()
): EffectiveDbSslState {
  const certsDir = resolveManagedCertsDir(env, cwd);
  const dropinDir = resolveDropinCertsDir(cwd);
  const policyFile = readPolicyFile(certsDir);

  const envLevelRaw = (env.DATABASE_SSL_MODE || '').trim().toLowerCase();
  const configuredLevel: DbSslSecurityLevel = policyFile?.security_level
    ? policyFile.security_level
    : isValidDbSslLevel(envLevelRaw)
      ? envLevelRaw
      : 'auto';

  const loaded: StoredDbCertificate[] = [];
  loaded.push(...scanDirectoryForCerts(certsDir, 'uploaded', true));
  if (dropinDir !== certsDir) {
    loaded.push(...scanDirectoryForCerts(dropinDir, 'folder', false));
  }

  const envCaPath = (env.DATABASE_CA_CERT_PATH || '').trim();
  if (envCaPath) {
    const resolvedEnvPath = path.resolve(cwd, envCaPath);
    if (resolvedEnvPath !== certsDir && resolvedEnvPath !== dropinDir) {
      loaded.push(...scanDirectoryForCerts(resolvedEnvPath, 'env_path', false));
    }
  }

  const envCaPem = (env.DATABASE_CA_CERT_PEM || '').trim();
  if (envCaPem) {
    try {
      const parsed = parseAndValidateCertificateInput(envCaPem);
      loaded.push({
        filename: 'DATABASE_CA_CERT_PEM (env)',
        source: 'env_pem',
        removable: false,
        pem: parsed.normalizedPem,
        certs: parsed.certs,
      });
    } catch {
      // Ignore invalid env PEM cleanly
    }
  }

  // Deduplicate identical PEMs across sources
  const uniqueCerts: StoredDbCertificate[] = [];
  const seenFingerprints = new Set<string>();
  for (const item of loaded) {
    const key = item.certs.map((c) => c.fingerprint256).join('|') || item.filename;
    if (seenFingerprints.has(key)) continue;
    seenFingerprints.add(key);
    uniqueCerts.push(item);
  }

  const caBundlePem =
    uniqueCerts.length > 0
      ? uniqueCerts
          .map((c) => c.pem.trim())
          .join('\n')
          .trim() + '\n'
      : undefined;

  let sslEnabled = false;
  let rejectUnauthorized = env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false';
  let verifyHostname = true;
  let effectiveMode: 'verify-full' | 'verify-ca' | 'require' | 'disabled' = 'disabled';

  if (configuredLevel === 'disable') {
    sslEnabled = false;
    rejectUnauthorized = false;
    verifyHostname = false;
    effectiveMode = 'disabled';
  } else if (configuredLevel === 'require') {
    sslEnabled = true;
    rejectUnauthorized = false;
    verifyHostname = false;
    effectiveMode = 'require';
  } else if (configuredLevel === 'verify-ca') {
    sslEnabled = true;
    rejectUnauthorized = true;
    verifyHostname = false;
    effectiveMode = 'verify-ca';
  } else if (configuredLevel === 'verify-full') {
    sslEnabled = true;
    rejectUnauthorized = true;
    verifyHostname = true;
    effectiveMode = 'verify-full';
  } else {
    // 'auto' — inherits existing shouldUseDbSsl() behavior + elevates when rejectUnauthorized is set
    sslEnabled = shouldUseDbSsl(databaseUrl, env.DATABASE_SSL);
    if (!sslEnabled) {
      effectiveMode = 'disabled';
      rejectUnauthorized = false;
      verifyHostname = false;
    } else if (!rejectUnauthorized) {
      effectiveMode = 'require';
      verifyHostname = false;
    } else {
      effectiveMode = 'verify-full';
      verifyHostname = true;
    }
  }

  return {
    security_level: configuredLevel,
    effective_mode: effectiveMode,
    ssl_enabled: sslEnabled,
    reject_unauthorized: rejectUnauthorized,
    verify_hostname: verifyHostname,
    ca_bundle_pem: caBundlePem,
    cert_count: uniqueCerts.reduce((acc, item) => acc + item.certs.length, 0),
    certificates: uniqueCerts.map(({ pem: _pem, ...rest }) => rest),
    certs_dir: certsDir,
    dropin_dir: dropinDir,
  };
}
