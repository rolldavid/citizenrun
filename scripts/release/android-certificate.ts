// The release check of the Android signing certificate (D-1078), run by eas.yml before every production
// Android build:
//   pnpm exec tsx scripts/release/android-certificate.ts
// Without ANDROID_CERT_FINGERPRINTS the production API cannot sign anyone in again on a new Android
// phone. Its public link file answers 404 then, so this reads that file and needs no credential. It
// checks that a certificate is set, not that it is the right one. Prints one line; exits 0 when the
// build may go on, 1 when it is refused.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { brandVariant } from '@citizenrun/shared';
import { z } from 'zod';

const LINK_FILE = '/.well-known/assetlinks.json';
const TIMEOUT_MS = 10_000;
const FINGERPRINT = /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/i;

const LinkFileSchema = z.array(
  z.object({
    target: z.object({
      package_name: z.string(),
      sha256_cert_fingerprints: z.array(z.string().regex(FINGERPRINT)).min(1),
    }),
  }),
);

export type CertificateVerdict = {
  allowed: boolean;
  reason: 'certificate_set' | 'certificate_missing' | 'host_missing' | 'site_unreachable';
};

/** Pure: whether a link file names a certificate for the package. */
export function namesCertificate(body: unknown, androidPackage: string): boolean {
  const parsed = LinkFileSchema.safeParse(body);
  return parsed.success && parsed.data.some((row) => row.target.package_name === androidPackage);
}

/** Reads the link file of `host`. A site that does not answer refuses the build too. */
export async function checkCertificate(
  target: { host: string | null; androidPackage: string },
  fetcher: typeof fetch,
): Promise<CertificateVerdict> {
  if (target.host === null) {
    return { allowed: false, reason: 'host_missing' };
  }
  let body: unknown;
  try {
    const response = await fetcher(`https://${target.host}${LINK_FILE}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 404) {
      return { allowed: false, reason: 'certificate_missing' };
    }
    if (!response.ok) {
      return { allowed: false, reason: 'site_unreachable' };
    }
    body = await response.json();
  } catch {
    return { allowed: false, reason: 'site_unreachable' };
  }
  return namesCertificate(body, target.androidPackage)
    ? { allowed: true, reason: 'certificate_set' }
    : { allowed: false, reason: 'certificate_missing' };
}

/** Runs the check for the production app; returns the exit code. */
export async function main(fetcher: typeof fetch): Promise<number> {
  const { host, androidPackage } = brandVariant('production');
  const verdict = await checkCertificate({ host, androidPackage }, fetcher);
  console.log(
    `android-certificate: ${verdict.allowed ? 'allowed' : 'refused'} ${verdict.reason}` +
      (verdict.reason === 'certificate_missing'
        ? '. Set ANDROID_CERT_FINGERPRINTS on the production API first.'
        : ''),
  );
  return verdict.allowed ? 0 : 1;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(fetch);
}
