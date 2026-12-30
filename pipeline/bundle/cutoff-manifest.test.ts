import { describe, expect, it } from 'vitest';
import type { StageMeta } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  checkGenerationCompatibility,
  freezeCutoffManifest,
  preserveReusedEvidenceDates,
  readCutoffManifest,
  writeCutoffManifest,
} from './cutoff-manifest.ts';

function stageMeta(
  stage: StageMeta['stage'],
  state: string,
  finishedAt: string,
  sha: string,
): StageMeta {
  return {
    stage,
    state,
    run_id: `run-${state}`,
    started_at: finishedAt,
    finished_at: finishedAt,
    git_sha: null,
    files: [{ name: 'districts', sha256: sha, rows: 10 }],
    checks: [{ name: stage, passed: true, detail: 'ok' }],
    datasets: {},
  };
}

describe('immutable nightly cutoff manifest, evidence preservation and generation compatibility', () => {
  it('freezes stage digests and exposes missing states independently of active stages', async () => {
    const bucket = createMemoryBucket();
    const manifest = freezeCutoffManifest({
      editionVersion: '20261229T090700Z-full',
      day: '2026-12-29',
      cutoffAt: new Date('2026-12-29T09:07:00.000Z'),
      schemaVersion: 1,
      schemaRevision: 36,
      geometryVersion: '20261229T090700Z-geometry',
      districtMapVintage: '2026',
      scope: { kind: 'full' },
      expectedStates: ['CA', 'NJ', 'NY'],
      previousValidRevision: '20261228T090700Z-full',
      stateInputs: [
        {
          state: 'CA',
          stageMetas: {
            's01-base': stageMeta('s01-base', 'CA', '2026-12-29T06:00:00.000Z', 'a'.repeat(64)),
            's05-deadlines': stageMeta(
              's05-deadlines',
              'CA',
              '2026-12-29T09:02:00.000Z',
              'b'.repeat(64),
            ),
          },
          completeness: 'complete',
          reuseAgeDays: 0,
          previousValidRevision: '20261228T090700Z-full',
          reason: 'fresh',
        },
        {
          state: 'NY',
          stageMetas: {
            's01-base': stageMeta('s01-base', 'NY', '2026-12-28T06:00:00.000Z', 'c'.repeat(64)),
          },
          completeness: 'reused',
          reuseAgeDays: 2,
          previousValidRevision: '20261228T090700Z-full',
          reason: 'late_after_cutoff',
        },
      ],
    });

    await writeCutoffManifest(bucket, manifest);
    const loaded = await readCutoffManifest(bucket, '20261229T090700Z-full');
    expect(loaded).toEqual(manifest);
    // NJ was absent from stateInputs, yet expected_states exposes it as missing independently!
    expect(manifest.missing_states).toEqual(['NJ']);
    expect(manifest.reused_states).toEqual(['NY']);
    expect(manifest.states['NJ']?.completeness).toBe('missing');
    expect(manifest.states['NJ']?.reason).toBe('missing_from_active_stages');
    expect(manifest.states['NY']?.reuse_age_days).toBe(2);
    expect(manifest.states['CA']?.stage_digests['s05-deadlines']?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('ensures a fresh state never erases old evidence dates on reused fields while keeping new dates on changed fields', () => {
    const previousRow = {
      source_key: 'nj:mayor',
      pay_annual_cents: 85_000_00,
      where_to_file: '123 Main St, Fixture City, NJ',
      field_meta: {
        pay_annual_cents: {
          source_url: 'https://nj.example.invalid/pay',
          retrieved_on: '2026-01-15',
          checked_at: '2026-01-15T12:00:00.000Z',
        },
        where_to_file: {
          source_url: 'https://nj.example.invalid/file',
          retrieved_on: '2026-02-01',
          checked_at: '2026-02-01T12:00:00.000Z',
        },
      },
    };
    const freshRow = {
      source_key: 'nj:mayor',
      // Reused unchanged pay value, but new where_to_file value
      pay_annual_cents: 85_000_00,
      where_to_file: '123 Main St, Annex B, Fixture City, NJ',
      field_meta: {
        pay_annual_cents: {
          source_url: 'https://nj.example.invalid/pay',
          retrieved_on: '2026-12-29',
          checked_at: '2026-12-29T09:07:00.000Z',
        },
        where_to_file: {
          source_url: 'https://nj.example.invalid/file',
          retrieved_on: '2026-12-29',
          checked_at: '2026-12-29T09:07:00.000Z',
        },
      },
    };

    const merged = preserveReusedEvidenceDates(freshRow, previousRow, [
      'pay_annual_cents',
      'where_to_file',
    ]);
    // Reused field keeps old evidence dates.
    expect(merged.field_meta.pay_annual_cents.retrieved_on).toBe('2026-01-15');
    expect(merged.field_meta.pay_annual_cents.checked_at).toBe('2026-01-15T12:00:00.000Z');
    // Changed field gets the fresh evidence dates.
    expect(merged.field_meta.where_to_file.retrieved_on).toBe('2026-12-29');
    expect(merged.field_meta.where_to_file.checked_at).toBe('2026-12-29T09:07:00.000Z');
  });

  it('refuses mixed generations with incompatible schemas or district maps', () => {
    const schemaMismatch = checkGenerationCompatibility({
      target: { schemaVersion: 2, schemaRevision: 36, districtMapVintage: '2026' },
      reused: { schemaVersion: 1, schemaRevision: 36, districtMapVintage: '2026' },
      reusedStates: ['NJ'],
    });
    expect(schemaMismatch.compatible).toBe(false);
    if (!schemaMismatch.compatible) {
      expect(schemaMismatch.reasons).toContain('schema_version_mismatch:2!=1');
    }

    const districtMapMismatch = checkGenerationCompatibility({
      target: {
        schemaVersion: 1,
        schemaRevision: 36,
        districtMapVintage: '2026',
        districtMapDigests: new Map([['NJ', '1'.repeat(64)]]),
      },
      reused: {
        schemaVersion: 1,
        schemaRevision: 36,
        districtMapVintage: '2025',
        districtMapDigests: new Map([['NJ', '2'.repeat(64)]]),
      },
      reusedStates: ['NJ'],
    });
    expect(districtMapMismatch.compatible).toBe(false);
    if (!districtMapMismatch.compatible) {
      expect(districtMapMismatch.reasons).toEqual([
        'district_map_vintage_mismatch:2026!=2025',
        'district_map_digest_mismatch:NJ',
      ]);
    }
  });
});
