// The certificates the transport's TLS client may use to build a chain. Some servers send only
// their own certificate; browsers fetch the missing intermediate through the certificate's
// Authority Information Access URL, and Node does not. The fetcher instead carries a small set of
// public intermediates (intermediates/README.md) and offers them next to Node's default roots.
// Verification stays on: Node never verifies a partial chain, so an intermediate here is never a
// trust anchor and every accepted chain still ends at a root of Node's store.
import { X509Certificate } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';

export const INTERMEDIATES_DIR = join(import.meta.dirname, 'intermediates');

/**
 * The intermediates in `dir` (PEM text in `.crt` files), in file-name order. A file that is not
 * a CA certificate, or is self-signed (a root, which would add a trust anchor), is refused.
 */
export function loadIntermediates(dir: string = INTERMEDIATES_DIR): string[] {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.crt'))
    .sort();
  return files.map((name) => {
    const pem = readFileSync(join(dir, name), 'utf8');
    const cert = new X509Certificate(pem);
    if (!cert.ca) {
      throw new Error(`intermediates/${name} is not a CA certificate`);
    }
    if (cert.checkIssued(cert) && cert.verify(cert.publicKey)) {
      throw new Error(`intermediates/${name} is self-signed; only intermediates are kept here`);
    }
    return pem;
  });
}

/** `base` followed by each of `extra` that is not already in it. */
export function withIntermediates(base: readonly string[], extra: readonly string[]): string[] {
  const seen = new Set(base.map((pem) => new X509Certificate(pem).fingerprint256));
  const out = [...base];
  for (const pem of extra) {
    const fingerprint = new X509Certificate(pem).fingerprint256;
    if (!seen.has(fingerprint)) {
      seen.add(fingerprint);
      out.push(pem);
    }
  }
  return out;
}

/** Adds `intermediates` to the default CA list every TLS client of this process starts with. */
export function addDefaultIntermediates(intermediates: readonly string[]): void {
  setDefaultCACertificates(withIntermediates(getCACertificates('default'), intermediates));
}

let installed = false;

/** Adds the committed intermediates once, before the transport's first request. */
export function installIntermediates(): void {
  if (installed) {
    return;
  }
  addDefaultIntermediates(loadIntermediates());
  installed = true;
}
