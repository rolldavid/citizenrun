import { X509Certificate } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { makeCert } from './test-certs.ts';

describe('makeCert', () => {
  it('always encodes valid DER, whatever the random serial and key', () => {
    // A random serial starts with a zero byte about once in 256 certificates; each must still
    // encode its INTEGERs minimally, or OpenSSL refuses the certificate.
    const root = makeCert('Fixture Root', { ca: true });
    const failures: string[] = [];
    for (let i = 0; i < 600; i += 1) {
      const ca = i % 2 === 0;
      const cert = makeCert(`Fixture ${String(i)}`, i % 3 === 0 ? { ca } : { ca, issuer: root });
      try {
        const parsed = new X509Certificate(cert.cert);
        expect(parsed.subject).toBe(`CN=Fixture ${String(i)}`);
      } catch (error) {
        failures.push(`${String(i)}: ${(error as Error).message}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
