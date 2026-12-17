import { createHash, X509Certificate } from 'node:crypto';
import { request } from 'node:https';
import { checkServerIdentity, type PeerCertificate } from 'node:tls';

export function verifyPin(host: string, cert: PeerCertificate, pins: string[]): Error | undefined {
  const error = checkServerIdentity(host, cert);
  if (error) return error;
  const spki = new X509Certificate(cert.raw).publicKey.export({ type: 'spki', format: 'der' });
  const pin = 'sha256/' + createHash('sha256').update(spki).digest('base64');
  return pins.includes(pin) ? undefined : new Error('TLS public key pin mismatch');
}

export function pinnedFetch(pins: string[], ca?: string): typeof fetch {
  if (!pins.length || pins.some(p => !/^sha256\/[A-Za-z0-9+/]{43}=$/.test(p))) throw new Error('Invalid TLS pins');
  return async (input, init) => {
    const url = new URL(String(input));
    if (url.protocol !== 'https:') throw new Error('TLS pinning requires HTTPS');
    return new Promise<Response>((resolve, reject) => {
      const req = request(url, {
        method: init?.method || 'GET',
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        ca: ca || undefined,
        rejectUnauthorized: true,
        agent: false,
        checkServerIdentity: (host, cert) => verifyPin(host, cert, pins),
        signal: init?.signal || undefined,
      }, res => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > 8 * 1024 * 1024) req.destroy(new Error('TLS response too large'));
          else chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => {
          const status = res.statusCode || 502;
          if (status >= 300 && status < 400) return reject(new Error('Pinned TLS redirects prohibited'));
          const headers = new Headers();
          for (const [key, value] of Object.entries(res.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
          resolve(new Response([204,205,304].includes(status) ? null : Buffer.concat(chunks), { status, headers }));
        });
      });
      req.on('error', reject);
      req.end(typeof init?.body === 'string' ? init.body : undefined);
    });
  };
}
