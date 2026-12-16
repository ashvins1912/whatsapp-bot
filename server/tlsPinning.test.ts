import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:https';
import { createHash, X509Certificate } from 'node:crypto';
import { pinnedFetch } from './tlsPinning';

test('pinned HTTPS validates trust, hostname and key; rejects wrong pin and HTTP', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'relaywa-tls-'));
  const out = join(dir, 'cert');
  let server: ReturnType<typeof createServer> | undefined;
  try {
    execFileSync('bash', ['scripts/generate-tls-certificate.sh', 'localhost', out], { stdio: 'ignore' });
    const cert = readFileSync(join(out, 'server.crt'), 'utf8');
    const key = readFileSync(join(out, 'server.key'));
    const pin = 'sha256/' + createHash('sha256').update(new X509Certificate(cert).publicKey.export({type:'spki',format:'der'})).digest('base64');
    server = createServer({ cert, key }, (_req,res) => res.end('ok'));
    await new Promise<void>(resolve => server!.listen(0, resolve));
    const address = server.address();
    assert(address && typeof address !== 'string');
    const url = 'https://localhost:' + address.port;
    assert.equal(await (await pinnedFetch([pin],cert)(url)).text(), 'ok');
    await assert.rejects(pinnedFetch(['sha256/' + Buffer.alloc(32).toString('base64')],cert)(url), /pin mismatch/);
    await assert.rejects(pinnedFetch([pin],cert)('http://localhost:' + address.port), /requires HTTPS/);
    await assert.rejects(pinnedFetch([pin])(url));
    await assert.rejects(pinnedFetch([pin],cert)('https://127.0.0.1:' + address.port));
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    rmSync(dir,{recursive:true,force:true});
  }
});
