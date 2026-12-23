import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brandVariant } from '@citizenrun/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { repoRoot } from '../lib/repo-root.ts';
import { checkCertificate, main, namesCertificate } from './android-certificate.ts';

const PACKAGE = 'org.example.fixture';
const TARGET = { host: 'app.example.test', androidPackage: PACKAGE };
const FINGERPRINT = Array.from({ length: 32 }, () => 'A1').join(':');

function linkFile(androidPackage: string, fingerprints: readonly string[]): unknown {
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: androidPackage,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}

function answering(status: number, body: unknown): typeof fetch {
  return () => Promise.resolve(new Response(JSON.stringify(body), { status }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the Android certificate check', () => {
  it('allows a build when the site names a certificate for the package', async () => {
    const fetcher = vi.fn(answering(200, linkFile(PACKAGE, [FINGERPRINT])));
    expect(await checkCertificate(TARGET, fetcher)).toEqual({
      allowed: true,
      reason: 'certificate_set',
    });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      'https://app.example.test/.well-known/assetlinks.json',
    ]);
  });

  it('refuses a build when the certificate is not set', async () => {
    expect(await checkCertificate(TARGET, answering(404, 'Not found'))).toEqual({
      allowed: false,
      reason: 'certificate_missing',
    });
    for (const body of [
      {},
      [],
      linkFile(PACKAGE, []),
      linkFile(PACKAGE, ['not a fingerprint']),
      linkFile('org.example.other', [FINGERPRINT]),
    ]) {
      expect(namesCertificate(body, PACKAGE)).toBe(false);
      expect(await checkCertificate(TARGET, answering(200, body))).toMatchObject({
        reason: 'certificate_missing',
      });
    }
  });

  it('refuses a build when it cannot tell', async () => {
    const unreachable = { allowed: false, reason: 'site_unreachable' };
    expect(await checkCertificate(TARGET, answering(503, {}))).toEqual(unreachable);
    expect(await checkCertificate(TARGET, () => Promise.reject(new Error('offline')))).toEqual(
      unreachable,
    );
    expect(
      await checkCertificate(TARGET, () => Promise.resolve(new Response('<html></html>'))),
    ).toEqual(unreachable);
    expect(await checkCertificate({ ...TARGET, host: null }, answering(200, []))).toEqual({
      allowed: false,
      reason: 'host_missing',
    });
  });

  it('exits 1 naming the variable to set, and 0 once it is set', async () => {
    const lines = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await main(answering(404, 'Not found'))).toBe(1);
    expect(String(lines.mock.calls[0]?.[0])).toContain('ANDROID_CERT_FINGERPRINTS');
    const { androidPackage } = brandVariant('production');
    expect(await main(answering(200, linkFile(androidPackage, [FINGERPRINT])))).toBe(0);
  });
});

describe('eas.yml', () => {
  type Step = { name?: string; if?: string; run?: string };
  const workflow = parse(readFileSync(join(repoRoot(), '.github/workflows/eas.yml'), 'utf8')) as {
    jobs: { build: { steps: Step[] } };
  }; // the shape the assertions below check

  it('checks the certificate before a production Android build, and before no other', () => {
    const { steps } = workflow.jobs.build;
    const check = steps.findIndex((step) => step.run?.includes('android-certificate.ts') === true);
    const build = steps.findIndex((step) => step.run?.includes('eas build') === true);
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(build);
    // A dispatch names its profile and platform; a version tag builds production for both platforms.
    // The closed test is another profile: its first upload is what gives the app its Play certificate.
    expect(steps[check]?.if).toBe(
      "(github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')) || (inputs.profile == 'production' && inputs.platform != 'ios')",
    );
  });
});
