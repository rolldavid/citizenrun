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
  type Step = { id?: string; if?: string; run?: string; 'continue-on-error'?: unknown };
  const { jobs } = parse(readFileSync(join(repoRoot(), '.github/workflows/eas.yml'), 'utf8')) as {
    jobs: Record<'plan' | 'build', { needs?: unknown; if?: unknown; steps: Step[] }>;
  }; // the shape the assertions below check

  it('checks the certificate before a production Android build, and before no other', () => {
    const { steps } = jobs.plan;
    const plan = steps.findIndex((step) => step.id === 'plan');
    const check = steps.findIndex((step) => step.run?.includes('android-certificate.ts') === true);
    expect(plan).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(plan);
    // The plan asks for the check for production builds that hold Android, and for no other: the
    // closed test's first upload is what gives the app its Play certificate (plan-build.test.ts).
    expect(steps[check]?.if).toBe("steps.plan.outputs.certificate == 'true'");
    expect(steps[check]).not.toHaveProperty('continue-on-error');
    // A failed check fails the job, and the job that asks for the build needs it.
    expect(jobs.build.needs).toBe('plan');
    expect(jobs.build).not.toHaveProperty('if');
    expect(
      jobs.build.steps.some((step) => step.run?.endsWith('build-status.ts order') === true),
    ).toBe(true);
  });
});
