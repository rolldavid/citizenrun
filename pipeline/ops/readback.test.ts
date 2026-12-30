import { describe, expect, it } from 'vitest';
import {
  BUNDLE_LOAD_STATUS_KEY,
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  BundleLoadStatusSchema,
  BundleManifestSchema,
  BundlePointerSchema,
  OpsSnapshotSchema,
} from '@citizenrun/shared';
import type { BundleLoadStatus, BundleManifest, OpsSnapshot } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  buildReadbackVerification,
  checkReportClockFromBucket,
  evaluateReportClockAlarm,
  readLatestReadback,
  verifyLoadedEditionFromBucket,
} from './readback.ts';

const EDITION = '20261229T090700Z-full';
const NOW = new Date('2026-12-29T10:43:00.000Z');

describe('post-load edition readback verification and independent missing-report clock alarm', () => {
  it('records counts by authority and family, accepted identity keys, rejected rows/reasons, and edition match', async () => {
    const bucket = createMemoryBucket();
    const manifest: BundleManifest = {
      format: 'citizenrun-bundle',
      kind: 'full',
      version: EDITION,
      schema_version: BUNDLE_SCHEMA_VERSION,
      schema_revision: BUNDLE_SCHEMA_REVISION,
      created_at: '2026-12-29T09:15:00.000Z',
      git_sha: 'a'.repeat(40),
      geometry_version: '20261229T090700Z-geometry',
      tiger_vintage: null,
      states: ['CA', 'NJ'],
      files: [
        {
          name: 'offices',
          state: null,
          path: 'offices.ndjson.gz',
          sha256: '1'.repeat(64),
          bytes: 1200,
          rows: 500,
        },
        {
          name: 'officeholders',
          state: null,
          path: 'officeholders.ndjson.gz',
          sha256: '2'.repeat(64),
          bytes: 900,
          rows: 420,
        },
      ],
      assets: [],
      datasets: {},
      checks: [],
      filing_sources: [],
      two_source_fields: 0,
      coverage_path: null,
      attribution_path: 'ATTRIBUTION.md',
    };

    await bucket.putJson(
      bucketKeys.pointer('full'),
      {
        kind: 'full',
        version: EDITION,
        manifest: `bundles/${EDITION}/manifest.json`,
        published_at: '2026-12-29T09:20:00.000Z',
      },
      BundlePointerSchema,
    );
    await bucket.putJson(
      bucketKeys.bundleFile(EDITION, 'manifest.json'),
      manifest,
      BundleManifestSchema,
    );

    const loads: BundleLoadStatus = {
      checked_at: '2026-12-29T10:40:00.000Z',
      loads: [
        {
          kind: 'full',
          latest: EDITION,
          status: 'loaded',
          failed_gate: null,
          active: {
            version: EDITION,
            loaded_at: '2026-12-29T09:25:00.000Z',
            rows: { offices: 500, officeholders: 420 },
          },
        },
      ],
    };
    await bucket.putJson(BUNDLE_LOAD_STATUS_KEY, loads, BundleLoadStatusSchema);

    const record = await verifyLoadedEditionFromBucket(bucket, {
      now: NOW,
      acceptedIdentityKeys: ['ca-governor', 'nj-governor'],
      rejectedRows: [{ reason: 'missing_effective_date', count: 2 }],
      sampledReads: [
        {
          query_name: 'state_offices',
          authority: 'NJ',
          expected_min_rows: 1,
          observed_rows: 120,
          matched: true,
        },
      ],
    });

    expect(record).not.toBeNull();
    if (record === null) throw new Error('expected readback record');
    expect(record.passed).toBe(true);
    expect(record.edition_match).toBe(true);
    expect(record.counts_by_authority).toEqual({ CA: 1, NJ: 1 });
    expect(record.counts_by_family).toEqual({ officeholders: 420, offices: 500 });
    expect(record.accepted_identity_keys_count).toBe(2);
    expect(record.rejected_rows_count).toBe(2);
    expect(record.rejected_reasons).toEqual([{ reason: 'missing_effective_date', count: 2 }]);

    const persisted = await readLatestReadback(bucket);
    expect(persisted).toEqual(record);
  });

  it('alarms independently on missing report, stale report, empty-after-nonempty, and edition mismatch', async () => {
    const missingAlarm = evaluateReportClockAlarm({
      now: NOW,
      latestReportAt: null,
      latestReportStateCount: null,
      priorNonEmptyReportSeen: false,
      latestReadback: null,
      activeLoadedEdition: EDITION,
    });
    expect(missingAlarm.ok).toBe(false);
    expect(missingAlarm.reasons).toEqual(['report_missing', 'readback_missing']);

    const mismatchedReadback = buildReadbackVerification({
      expectedEdition: EDITION,
      loadStatus: {
        status: 'ok',
        report: {
          checked_at: '2026-12-29T10:40:00.000Z',
          loads: [
            {
              kind: 'full',
              latest: EDITION,
              status: 'rejected',
              failed_gate: 'shrink:offices',
              active: {
                version: '20261228T090700Z-full',
                loaded_at: '2026-12-28T09:25:00.000Z',
                rows: { offices: 490 },
              },
            },
          ],
        },
      },
      observed: {
        countsByAuthority: { NJ: 1 },
        countsByFamily: { offices: 490 },
        acceptedIdentityKeys: ['nj-governor'],
        rejectedRows: [],
      },
      now: NOW,
    });
    expect(mismatchedReadback.passed).toBe(false);
    expect(mismatchedReadback.edition_match).toBe(false);

    const regressionAlarm = evaluateReportClockAlarm({
      now: NOW,
      latestReportAt: '2026-12-28T06:00:00.000Z', // > 26h old
      latestReportStateCount: 0,
      priorNonEmptyReportSeen: true,
      latestReadback: mismatchedReadback,
      activeLoadedEdition: EDITION,
    });
    expect(regressionAlarm.ok).toBe(false);
    expect(regressionAlarm.reasons).toEqual([
      'report_stale',
      'empty_after_nonempty',
      'readback_edition_mismatch',
      'readback_failed',
    ]);

    // Bucket-backed clock check detects empty-after-nonempty from prior dated ops snapshot.
    const bucket = createMemoryBucket();
    const priorSnap: OpsSnapshot = {
      version: 1,
      generated_at: '2026-12-28T10:43:00.000Z',
      git_sha: 'a'.repeat(40),
      schedules: [],
      sources: [],
      blockers: [],
      coverage: {
        version: '20261228T090700Z-full',
        generated_at: '2026-12-28T09:20:00.000Z',
        states: [
          {
            state: 'NJ',
            offices: 100,
            holders: 80,
            deadlines_known: 90,
            results: 10,
            money: 5,
            past_target: 0,
          },
        ],
      },
      owner_saves: null,
    };
    const emptyLatestSnap: OpsSnapshot = {
      ...priorSnap,
      generated_at: '2026-12-29T10:43:00.000Z',
      coverage: {
        version: EDITION,
        generated_at: '2026-12-29T09:20:00.000Z',
        states: [],
      },
    };
    await bucket.putJson(bucketKeys.opsSnapshot('20261228T104300Z'), priorSnap, OpsSnapshotSchema);
    await bucket.putJson(bucketKeys.opsLatest(), emptyLatestSnap, OpsSnapshotSchema);

    const bucketAlarm = await checkReportClockFromBucket(bucket, NOW);
    expect(bucketAlarm.ok).toBe(false);
    expect(bucketAlarm.reasons).toContain('empty_after_nonempty');
    expect(bucketAlarm.reasons).toContain('readback_missing');
  });
});
