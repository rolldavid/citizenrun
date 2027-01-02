import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { BGeometrySchema } from '@citizenrun/shared';
import type { BGeometry, BZipCentroid, BundleManifest } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Fact } from '../lib/facts.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { encodeFileAsync, sha256Hex } from './files.ts';
import { planGeometryAsync } from './geometry.ts';
import { BundleSpillStore, geometrySummaryRow } from './spill.ts';

function geomRow(
  sourceKey: string,
  hash: string,
  wkb:
    | string
    | null = '0103000000010000000400000000000000000000000000000000000000000000000000f03f00000000000000000000000000000000000000000000f03f00000000000000000000000000000000',
): BGeometry {
  return {
    source_key: sourceKey,
    lookup_wkb: wkb,
    display_wkb: wkb,
    label_point: wkb === null ? null : [-84.5, 42.7],
    outline_svg: wkb === null ? null : 'M0 0 L10 0 L10 10 Z',
    outline_bbox: wkb === null ? null : [0, 0, 10, 10],
    geom_hash: hash,
  };
}

const ZIP_ROWS: readonly BZipCentroid[] = [
  { source_key: 'zcta:48933', zip: '48933', state: 'MI', lng: -84.5555, lat: 42.7325 },
  { source_key: 'zcta:90001', zip: '90001', state: 'CA', lng: -118.2487, lat: 33.9731 },
];

describe('BundleSpillStore', () => {
  it('produces lightweight geometry summaries while preserving byte-for-byte planGeometry parity with planGeometryAsync', async () => {
    const store = new BundleSpillStore();
    const caRows = [
      geomRow('tiger:state:06', 'a'.repeat(64)),
      geomRow('parent_fallback:ca:1', 'b'.repeat(64), null),
    ];
    const miRows = [
      geomRow('tiger:state:26', 'c'.repeat(64)),
      geomRow('tiger:vtd:260010001', 'd'.repeat(64)),
    ];
    let spillDir = '';
    try {
      const caSummary = await store.spillGeometry('CA', caRows);
      const miSummary = await store.spillGeometry('MI', miRows);
      spillDir = dirname(store.geometryMeta('CA')?.filePath ?? '');

      expect(caSummary).toEqual(caRows.map(geometrySummaryRow));
      expect(caSummary[0]?.lookup_wkb).toBe('0');
      expect(caSummary[0]?.display_wkb).toBe('0');
      expect(caSummary[0]?.outline_svg).toBeNull();
      expect(caSummary[1]?.lookup_wkb).toBeNull();
      expect(caSummary[1]?.display_wkb).toBeNull();
      expect(miSummary).toHaveLength(2);
      expect(store.geometryStates()).toEqual(['CA', 'MI']);

      // Fresh plan matches planGeometryAsync byte-for-byte.
      const baseline = await planGeometryAsync(
        new Map([
          ['CA', caRows],
          ['MI', miRows],
        ]),
        ZIP_ROWS,
        null,
      );
      const spilled = await store.planGeometry(ZIP_ROWS, null);
      expect(spilled.changed).toBe(baseline.changed);
      expect(
        spilled.files.map(({ name, state, path, sha256, bytes, rows }) => ({
          name,
          state,
          path,
          sha256,
          bytes,
          rows,
        })),
      ).toEqual(
        baseline.files.map(({ name, state, path, sha256, bytes, rows }) => ({
          name,
          state,
          path,
          sha256,
          bytes,
          rows,
        })),
      );

      for (let i = 0; i < baseline.files.length; i += 1) {
        const baseFile = baseline.files[i];
        const spilledFile = spilled.files[i];
        expect(baseFile).toBeDefined();
        expect(spilledFile).toBeDefined();
        const actualBytes =
          spilledFile?.data ??
          (spilledFile?.filePath ? await store.readSpilledBytes(spilledFile.filePath) : null);
        expect(actualBytes).toEqual(baseFile?.data);
      }

      // Unchanged against current manifest reuses holder paths and sets filePath/data to null.
      const currentManifest = {
        version: '20261231T000000Z-geometry',
        files: baseline.files.map(({ name, state, path, sha256, bytes, rows }) => ({
          name,
          state,
          path,
          sha256,
          bytes,
          rows,
        })),
      } as unknown as BundleManifest;
      const unchanged = await store.planGeometry(ZIP_ROWS, currentManifest);
      expect(unchanged.changed).toBe(false);
      expect(unchanged.files.every((f) => f.data === null && f.filePath === null)).toBe(true);
      expect(unchanged.files.map((f) => f.path)).toEqual([
        '../20261231T000000Z-geometry/geometry/CA.ndjson.gz',
        '../20261231T000000Z-geometry/geometry/MI.ndjson.gz',
        '../20261231T000000Z-geometry/zip_centroids.ndjson.gz',
      ]);

      // Filtering spilled geometry re-encodes identically to in-memory filtering.
      const firstMi = miRows[0];
      if (firstMi === undefined) throw new Error('expected first MI row');
      await store.filterGeometry('MI', new Set(['tiger:state:26']));
      expect(await store.readGeometry('MI')).toEqual([firstMi]);
      const filteredBaseline = await planGeometryAsync(
        new Map([
          ['CA', caRows],
          ['MI', [firstMi]],
        ]),
        ZIP_ROWS,
        currentManifest,
      );
      const filteredSpilled = await store.planGeometry(ZIP_ROWS, currentManifest);
      expect(filteredSpilled.changed).toBe(true);
      expect(
        filteredSpilled.files.map(({ name, state, path, sha256, bytes, rows }) => ({
          name,
          state,
          path,
          sha256,
          bytes,
          rows,
        })),
      ).toEqual(
        filteredBaseline.files.map(({ name, state, path, sha256, bytes, rows }) => ({
          name,
          state,
          path,
          sha256,
          bytes,
          rows,
        })),
      );
    } finally {
      await store.cleanup();
    }
    expect(spillDir).not.toBe('');
    expect(existsSync(spillDir)).toBe(false);
  });

  it('spills and restores per-state facts losslessly and deletes spill files on takeFacts', async () => {
    const store = new BundleSpillStore();
    const facts: Fact[] = [
      {
        table: 'offices',
        key: 'mi-governor',
        field: 'pay_annual_cents',
        value: 15_930_000,
        origin: 's06-extract',
        evidence: {
          kind: 'page',
          value: 15_930_000,
          source_url: 'https://www.michigan.gov/example',
          quote: 'Governor salary is $159,300 annually.',
          rule_citation: null,
          checked_at: '2026-12-30T12:00:00.000Z',
        },
      },
      {
        table: 'districts',
        key: 'tiger:state:26',
        field: 'lean',
        value: 2,
        origin: 's11-lean',
        evidence: {
          kind: 'estimate',
          value: 2,
          source_url: 'https://example.gov/results',
          quote: null,
          rule_citation: null,
          checked_at: '2026-12-30T12:00:00.000Z',
        },
      },
    ];
    try {
      await store.spillFacts('MI', facts);
      await store.spillFacts('CA', []);
      expect(await store.takeFacts('CA')).toEqual([]);
      expect(await store.takeFacts('MI')).toEqual(facts);
      // Taking a second time returns empty because the file was consumed and removed.
      expect(await store.takeFacts('MI')).toEqual([]);
    } finally {
      await store.cleanup();
    }
  });

  it('spills verified accepted geometry bytes directly without retaining WKB or re-encoding canonical files', async () => {
    const store = new BundleSpillStore();
    const wyRows = [
      geomRow('tiger:state:56', 'e'.repeat(64)),
      geomRow('tiger:vtd:560010001', 'f'.repeat(64)),
    ];
    try {
      const canonical = await encodeFileAsync(wyRows, BGeometrySchema, 'geometry');
      const summary = await store.spillVerifiedGeometryBytes(
        'WY',
        canonical.bytes,
        canonical.sha256,
      );
      expect(summary).toEqual(wyRows.map(geometrySummaryRow));
      expect(store.geometryMeta('WY')).toMatchObject({
        state: 'WY',
        sha256: canonical.sha256,
        bytes: canonical.bytes.byteLength,
        rows: 2,
      });
      expect(await store.readGeometry('WY')).toEqual(wyRows);

      // Non-canonical gzip bytes (OS byte 0xff / unsorted rows) still normalize to canonical output.
      const [firstWy, secondWy] = wyRows;
      if (firstWy === undefined || secondWy === undefined) throw new Error('expected 2 WY rows');
      const nonCanonical = encodeNdjsonGz([secondWy, firstWy]);
      const normalizedSummary = await store.spillVerifiedGeometryBytes(
        'WY',
        nonCanonical,
        sha256Hex(nonCanonical),
      );
      expect(normalizedSummary).toEqual([secondWy, firstWy].map(geometrySummaryRow));
      expect(store.geometryMeta('WY')?.sha256).toBe(canonical.sha256);
      expect(await store.readGeometry('WY')).toEqual(wyRows);

      // Digest mismatch or invalid geometry line returns null.
      expect(
        await store.spillVerifiedGeometryBytes('WY', canonical.bytes, '0'.repeat(64)),
      ).toBeNull();
      const badBytes = encodeNdjsonGz([{ source_key: 'bad-geom', geom_hash: 'not-a-hash' }]);
      expect(
        await store.spillVerifiedGeometryBytes('WY', badBytes, sha256Hex(badBytes)),
      ).toBeNull();
    } finally {
      await store.cleanup();
    }
  });
});
