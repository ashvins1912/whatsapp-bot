import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  deleteManagedDbCertificate,
  parseAndValidateCertificateInput,
  resolveConfinedCertPath,
  resolveEffectiveDbSslState,
  sanitizeCertFilename,
  saveDbSslPolicy,
  saveManagedDbCertificate,
} from './dbSslCerts';

function generateSelfSignedCertPem(cn = 'db.internal.test'): string {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relaywa-cert-test-'));
  try {
    const keyPath = path.join(tmp, 'ca.key');
    const crtPath = path.join(tmp, 'ca.crt');
    execFileSync('openssl', [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '30',
      '-subj',
      `/CN=${cn}`,
      '-keyout',
      keyPath,
      '-out',
      crtPath,
    ]);
    return fs.readFileSync(crtPath, 'utf8');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('certificate parser validates real X.509 certs, rejects private keys, and prevents path traversal', () => {
  const certPem = generateSelfSignedCertPem('pg.prod.internal');
  const parsed = parseAndValidateCertificateInput(certPem);
  assert.equal(parsed.certs.length, 1);
  assert.match(parsed.certs[0].subject, /pg\.prod\.internal/);
  assert.match(parsed.certs[0].fingerprint256, /^[A-F0-9:]+$/i);

  // Reject private keys strictly
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  assert.throws(() => parseAndValidateCertificateInput(privPem), /Private keys are not permitted/i);
  assert.throws(() => parseAndValidateCertificateInput(certPem + '\n' + privPem), /Private keys/i);
  assert.throws(() => parseAndValidateCertificateInput('not-a-cert'), /Could not parse a valid X\.509/i);

  // Filename and path confinement
  assert.equal(sanitizeCertFilename('RDS Root CA 2025.crt'), 'RDS-Root-CA-2025.crt');
  assert.equal(sanitizeCertFilename('prod-ca'), 'prod-ca.crt');
  assert.throws(() => sanitizeCertFilename('../etc/passwd'), /Invalid certificate filename/i);
  assert.throws(() => sanitizeCertFilename('bad.sh'), /Invalid certificate filename/i);

  const safeDir = path.join(os.tmpdir(), 'confined-certs');
  const confined = resolveConfinedCertPath(safeDir, 'ca.pem');
  assert.ok(confined.startsWith(path.resolve(safeDir) + path.sep));
});

test('loads certificates from both admin uploads and drop-in folder and resolves SSL security levels', () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'relaywa-dbssl-'));
  try {
    const uploadPem = generateSelfSignedCertPem('uploaded-ca.internal');
    const folderPem = generateSelfSignedCertPem('dropin-ca.internal');

    // 1. Admin uploads .crt into managed .data/certs folder
    const saved = saveManagedDbCertificate('aws-rds-ca.crt', uploadPem, {}, workspace);
    assert.equal(saved.filename, 'aws-rds-ca.crt');
    assert.equal(saved.source, 'uploaded');

    // 2. Admin places another .crt manually into <cwd>/certs folder
    const dropinDir = path.join(workspace, 'certs');
    fs.mkdirSync(dropinDir, { recursive: true });
    fs.writeFileSync(path.join(dropinDir, 'custom-root.pem'), folderPem, 'utf8');

    // Also drop a private key file to ensure folder scanner ignores it safely
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    fs.writeFileSync(
      path.join(dropinDir, 'leaked.crt'),
      privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
    );

    // Default 'auto' against remote URL enables verify-full with both CA certs bundled
    const autoRemote = resolveEffectiveDbSslState(
      'postgresql://user:pass@db.example.com:5432/app',
      {},
      workspace
    );
    assert.equal(autoRemote.effective_mode, 'verify-full');
    assert.equal(autoRemote.ssl_enabled, true);
    assert.equal(autoRemote.reject_unauthorized, true);
    assert.equal(autoRemote.verify_hostname, true);
    assert.equal(autoRemote.cert_count, 2);
    assert.ok(autoRemote.ca_bundle_pem?.includes('-----BEGIN CERTIFICATE-----'));

    // Admin sets security level explicitly to 'verify-ca'
    saveDbSslPolicy('verify-ca', {}, workspace);
    const verifyCa = resolveEffectiveDbSslState(
      'postgresql://user:pass@127.0.0.1:5432/app',
      {},
      workspace
    );
    assert.equal(verifyCa.security_level, 'verify-ca');
    assert.equal(verifyCa.effective_mode, 'verify-ca');
    assert.equal(verifyCa.ssl_enabled, true);
    assert.equal(verifyCa.reject_unauthorized, true);
    assert.equal(verifyCa.verify_hostname, false);

    // Admin sets 'require' (TLS without CA check)
    saveDbSslPolicy('require', {}, workspace);
    const reqMode = resolveEffectiveDbSslState('', {}, workspace);
    assert.equal(reqMode.effective_mode, 'require');
    assert.equal(reqMode.ssl_enabled, true);
    assert.equal(reqMode.reject_unauthorized, false);

    // Deleting uploaded cert removes only the managed uploaded file
    assert.equal(deleteManagedDbCertificate('aws-rds-ca.crt', {}, workspace), true);
    assert.equal(deleteManagedDbCertificate('aws-rds-ca.crt', {}, workspace), false);
    const afterDelete = resolveEffectiveDbSslState('postgresql://user:pass@db.example.com/app', {}, workspace);
    assert.equal(afterDelete.cert_count, 1);
    assert.equal(afterDelete.certificates[0].filename, 'custom-root.pem');
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});
