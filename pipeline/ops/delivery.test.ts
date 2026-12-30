import type { BundleLoadStatus, BundleManifest } from '@citizenrun/shared';
import {
  BUNDLE_LOAD_STATUS_KEY,
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  BundleLoadStatusSchema,
  BundleManifestSchema,
  FilingMatchReceiptSchema,
  filingMatchReceiptKey,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { FIXTURE_VERSION } from '../bundle/__fixtures__/coverage-report/zz-stats.fixtures.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { writeCoverageAndSaves } from './__fixtures__/zz-home.ts';
import { deliverySummary } from './delivery.ts';

const now = '2026-12-10T09:30:00.000Z';
const defaultOpts = { clock: () => new Date(now), withholds: [] as const };
const snapshot = {
  generated_at: now,
  coverage: { version: FIXTURE_VERSION, generated_at: now, states: [] },
  sources: [],
};
const receipt = {
  version: FIXTURE_VERSION,
  checked_at: now,
  status: 'matched' as const,
  outcome: { known: 12, matched: 0, created: 0, queued: 8, gone: 2, results_closed: 1 },
  inventory: {
    active: 110,
    pending: 16,
    no_jurisdiction: 4,
    no_office: 3,
    no_election: 7,
    ambiguous_office: 1,
    review: 1,
    unresolved_results: 32,
  },
};

describe('daily data delivery', () => {
  it('names the serving version and failed gate after publication and rejects stale confirmations', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    const attempt = {
      kind: 'full' as const,
      latest: FIXTURE_VERSION,
      status: 'rejected' as const,
      failed_gate: 'shrink:office_powers',
      active: {
        version: '20261101T000000Z-full',
        loaded_at: '2026-11-01T04:01:00.000Z',
        rows: { office_powers: 454268 },
      },
    };
    const loads = { checked_at: now, loads: [attempt] };
    await bucket.putJson<BundleLoadStatus>(BUNDLE_LOAD_STATUS_KEY, loads, BundleLoadStatusSchema);
    const report = await deliverySummary(bucket, snapshot, defaultOpts);
    expect(report.warnings).toContain(
      'full publication ' +
        FIXTURE_VERSION +
        ' · rejected · shrink:office_powers · active 20261101T000000Z-full',
    );
    expect(report.markdown).toContain('Active in app · 20261101T000000Z-full');
    const stale = await deliverySummary(
      bucket,
      {
        ...snapshot,
        generated_at: '2026-12-10T10:30:01.000Z',
      },
      { clock: () => new Date('2026-12-10T10:30:01.000Z'), withholds: [] },
    );
    expect(stale.markdown).toContain('Database acceptance unconfirmed');
    expect(stale.markdown).not.toContain('Active in app');
    expect(stale.warnings).toContain('Database load report stale. App editions are unconfirmed.');
    const accepted = {
      ...attempt,
      status: 'loaded' as const,
      failed_gate: null,
      active: { ...attempt.active, version: FIXTURE_VERSION },
    };
    await bucket.putJson<BundleLoadStatus>(
      BUNDLE_LOAD_STATUS_KEY,
      { checked_at: now, loads: [accepted] },
      BundleLoadStatusSchema,
    );
    const live = await deliverySummary(bucket, snapshot, defaultOpts);
    expect(live.markdown).toContain('Active in app · ' + FIXTURE_VERSION);
    expect(live.warnings.some((w) => w.includes(FIXTURE_VERSION))).toBe(false);
    expect(live.warnings).toContain('full bundle lacks a matching worker receipt');
  });

  it('accepts a worker load report written after snapshot start using the current wall clock', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    await bucket.putJson<BundleLoadStatus>(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: '2026-12-21T18:45:10.000Z',
        loads: [
          {
            kind: 'full',
            latest: FIXTURE_VERSION,
            status: 'loaded',
            failed_gate: null,
            active: {
              version: FIXTURE_VERSION,
              loaded_at: '2026-12-21T18:00:00.000Z',
              rows: { offices: 100 },
            },
          },
        ],
      },
      BundleLoadStatusSchema,
    );
    const report = await deliverySummary(
      bucket,
      { ...snapshot, generated_at: '2026-12-21T18:44:02.000Z' },
      { clock: () => new Date('2026-12-21T18:48:00.000Z'), withholds: [] },
    );
    expect(report.markdown).toContain('Database checked · 2026-12-21T18:45:10.000Z');
    expect(report.markdown).toContain('Active in app · ' + FIXTURE_VERSION);
    expect(report.warnings.some((w) => w.startsWith('Database load report'))).toBe(false);
  });

  it('surfaces active bundle file withholds and their expiry in ops output', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    await bucket.putJson(
      bucketKeys.bundleFile(FIXTURE_VERSION, 'manifest.json'),
      {
        format: 'citizenrun-bundle',
        kind: 'full',
        version: FIXTURE_VERSION,
        schema_version: BUNDLE_SCHEMA_VERSION,
        schema_revision: BUNDLE_SCHEMA_REVISION,
        created_at: now,
        git_sha: '0'.repeat(40),
        geometry_version: '20261207T093000Z-geometry',
        tiger_vintage: null,
        states: ['TN'],
        files: [],
        assets: [],
        datasets: {},
        checks: [
          { name: 'withheld:results', passed: true, detail: 'rows=46469,expires=2027-01-07' },
        ],
        filing_sources: [],
        two_source_fields: 0,
        coverage_path: `../../${bucketKeys.coverage(FIXTURE_VERSION)}`,
        attribution_path: 'ATTRIBUTION.md',
      },
      BundleManifestSchema,
    );
    const report = await deliverySummary(bucket, snapshot, {
      clock: () => new Date(now),
      withholds: [
        {
          file: 'results',
          reason: 'Hold out results until state recovery finishes.',
          expires_on: '2027-01-07',
        },
      ],
    });
    expect(report.warnings).toContain('Bundle file results withheld until 2027-01-07');
    expect(report.markdown).toContain('Withheld bundle file · results · expires 2027-01-07');
    expect(report.markdown).toContain('Withheld file · results · rows=46469,expires=2027-01-07');
  });

  it('gives each lane its own line, and names the one the app does not have', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    const older = '20261101T000000Z-full';
    const put = (version: string, people: string) =>
      bucket.putJson(
        bucketKeys.bundleFile(version, 'manifest.json'),
        {
          format: 'citizenrun-bundle',
          kind: 'full',
          version,
          schema_version: BUNDLE_SCHEMA_VERSION,
          schema_revision: BUNDLE_SCHEMA_REVISION,
          created_at: now,
          git_sha: '0'.repeat(40),
          geometry_version: '20261101T000000Z-geometry',
          tiger_vintage: null,
          states: ['TN'],
          files: [
            { name: 'offices', sha256: 'a'.repeat(64) },
            { name: 'people', sha256: people.repeat(64) },
          ].map((file) => ({
            ...file,
            state: null,
            path: `${file.name}.ndjson.gz`,
            bytes: 1,
            rows: 1,
          })),
          assets: [],
          datasets: {
            fixture: {
              edition: '2026',
              downloaded_on: '2026-10-31',
              source_url: 'https://example.test/fixture',
            },
          },
          checks: [],
          filing_sources: [],
          two_source_fields: 0,
          coverage_path: `../../${bucketKeys.coverage(version)}`,
          attribution_path: 'ATTRIBUTION.md',
        } as BundleManifest,
        BundleManifestSchema,
      );
    await put(older, 'b');
    await put(FIXTURE_VERSION, 'c');
    const loadedAt = '2026-11-01T04:01:00.000Z';
    await bucket.putJson<BundleLoadStatus>(
      BUNDLE_LOAD_STATUS_KEY,
      {
        checked_at: now,
        loads: [
          {
            kind: 'full',
            latest: FIXTURE_VERSION,
            status: 'rejected',
            failed_gate: 'references',
            active: { version: older, loaded_at: loadedAt, rows: {} },
          },
        ],
      },
      BundleLoadStatusSchema,
    );
    const { markdown } = await deliverySummary(bucket, snapshot, defaultOpts);
    const lanes = markdown.split('\n').filter((line) => line.startsWith('  - Lane '));
    expect(lanes).toHaveLength(2);
    expect(lanes[0]).toMatch(/^ {2}- Lane calendar · oldest source 2026-10-31 · published /);
    expect(lanes[0]).toContain(`unchanged since the edition loaded ${loadedAt}`);
    expect(lanes[1]).toMatch(/^ {2}- Lane people .* · not live · rejected by references$/);
  });

  it('separates unknown publications and missing worker evidence from measured zeros', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    const report = await deliverySummary(bucket, snapshot, defaultOpts);
    expect(report.warnings).toContain('full bundle lacks a matching worker receipt');
    expect(report.warnings).toContain('money publication missing or invalid');
    expect(report.warnings).toContain('Full publication is over 48 hours old');
    expect(report.warnings).toContain('Filing source inventory is unmeasured');
    expect(report.warnings).toContain('No record body dates available to check');
    expect(report.warnings).toContain('Conflict checks are incomplete');
    expect(report.markdown).toContain('Oldest record date');
    expect(report.markdown).toContain('| TN |');
    expect(report.markdown).toContain('votes_state');
    expect(report.markdown).not.toContain('active filings 0');
  });
  it('reports held and all-queued passes, keeping pass counts separate from accumulated totals', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    await bucket.putJson(
      filingMatchReceiptKey(FIXTURE_VERSION),
      { ...receipt, status: 'held' },
      FilingMatchReceiptSchema,
    );
    const report = await deliverySummary(bucket, snapshot, defaultOpts);
    expect(report.warnings).toContain('full filing match was held');
    expect(report.warnings).toContain('full queued filings without a new match or creation');
    expect(report.markdown).toContain('queued 8');
    expect(report.markdown).toContain('active filings 110');
    expect(report.markdown).toContain('election 7');
    expect(report.markdown).toContain('unresolved result entries 32');
  });
  it('separates pre-pass leads from new matches and rejects private or inconsistent rechecks', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    const counts = { state: 'ZZ', checked: 7, offices: 4, contests: 2 };
    await bucket.putJson(
      filingMatchReceiptKey(FIXTURE_VERSION),
      { ...receipt, recheck: [counts, { ...counts, state: 'ZY', contests: 3 }] },
      FilingMatchReceiptSchema,
    );
    const report = await deliverySummary(bucket, snapshot, defaultOpts);
    expect(report.markdown).toContain(
      'open placement failures 14 · live office hints 8 · compatible contests 5 · review only',
    );
    expect(report.markdown).toContain('by state · ZY 3 · ZZ 2');
    expect(report.markdown).toContain('matched 0');
    for (const recheck of [
      [counts, counts],
      [{ ...counts, name: 'Fixture' }],
      [{ ...counts, offices: 8 }],
      [{ ...counts, contests: 5 }],
      [{ ...counts, contests: -1 }],
    ]) {
      expect(FilingMatchReceiptSchema.safeParse({ ...receipt, recheck }).success).toBe(false);
    }
  });
  it('refuses a report under the wrong edition and rejects private and invalid fields', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    await bucket.putJson(
      filingMatchReceiptKey(FIXTURE_VERSION),
      { ...receipt, version: '20261103T030000Z-full' },
      FilingMatchReceiptSchema,
    );
    const report = await deliverySummary(
      bucket,
      { ...snapshot, sources: null, coverage: null },
      defaultOpts,
    );
    expect(report.warnings).toContain('full bundle lacks a matching worker receipt');
    expect(report.warnings).toContain('Source freshness is unmeasured');
    expect(report.markdown).not.toContain('active filings 110');
    expect(
      FilingMatchReceiptSchema.safeParse({
        ...receipt,
        outcome: { ...receipt.outcome, raw: 'private' },
      }).success,
    ).toBe(false);
    expect(
      FilingMatchReceiptSchema.safeParse({
        ...receipt,
        inventory: { ...receipt.inventory, pending: -1 },
      }).success,
    ).toBe(false);
    expect(() => filingMatchReceiptKey('../raw')).toThrow();
  });

  it('surfaces firing workflow job alarms in warnings and a Job alarms summary section', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    const report = await deliverySummary(bucket, snapshot, {
      ...defaultOpts,
      jobAlarms: [
        {
          workflow: 'pipeline-local.yml',
          jobName: 'local-bodies (TX)',
          ok: false,
          reason: 'timed_out',
          lastSuccessAt: '2026-12-05T04:00:00.000Z',
          lastAttemptAt: '2026-12-07T07:17:00.000Z',
          lastConclusion: 'timed_out',
          ageHours: 54.7,
          thresholdHours: 26,
        },
      ],
    });
    expect(
      report.warnings.some((w) => w.includes('pipeline-local.yml · local-bodies (TX) · timed_out')),
    ).toBe(true);
    expect(report.markdown).toContain('### Job alarms');
    expect(report.markdown).toContain('pipeline-local.yml · local-bodies (TX) · timed_out');
  });

  it('surfaces a 30-hour full-edition age alarm in warnings and summary markdown', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    const report = await deliverySummary(bucket, snapshot, {
      ...defaultOpts,
      fullEditionAlarm: {
        ok: false,
        status: 'stale',
        version: '20261208T200000Z-full',
        publishedAt: '2026-12-08T20:00:00.000Z',
        ageHours: 37.5,
        thresholdHours: 30,
      },
    });
    expect(
      report.warnings.some((w) =>
        w.includes('Full edition age alarm · newest written full edition 20261208T200000Z-full'),
      ),
    ).toBe(true);
    expect(report.markdown).toContain('### Full edition watch');
    expect(report.markdown).toContain('20261208T200000Z-full is 37.5h old (threshold 30h)');
  });
});
