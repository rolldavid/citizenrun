import { describe, expect, it } from 'vitest';
import { KindBundleStatsSchema, KindManifestSchema, KindPointerSchema } from './kind-manifest.ts';
import { MONEY_FILES_R5 } from './money-schemas.ts';

const SHA = 'a'.repeat(64);
const AT = '2026-11-16T12:00:00.000Z';
const VERSION = '20261116T120000Z-money';

const MANIFEST = {
  format: 'citizenrun-bundle',
  kind: 'money',
  version: VERSION,
  schema_version: 1,
  schema_revision: 5,
  created_at: AT,
  git_sha: 'b'.repeat(40),
  scopes: ['federal'],
  bodies: [],
  rule_version: null,
  rubric_version: null,
  files: MONEY_FILES_R5.map((name) => ({
    name,
    part: '',
    path: `${name}.ndjson.gz`,
    sha256: SHA,
    bytes: 100,
    rows: 1,
  })),
  datasets: {
    'fec-cm': {
      edition: '2026-11-15',
      downloaded_on: '2026-11-15',
      source_url: 'https://www.fec.gov/data/browse-data/?tab=bulk-data',
    },
  },
  checks: [{ name: 'money_gate_01', passed: true, detail: 'fixture' }],
  reports_path: `../../reports/funding/${VERSION}/`,
  attribution_path: 'ATTRIBUTION.md',
};

const POINTER = {
  kind: 'money',
  version: VERSION,
  manifest: `bundles/${VERSION}/manifest.json`,
  published_at: AT,
};

const STATS = {
  schema_version: 1,
  geometry_version: null,
  counts: { money_receipts: { rows: 10, inserted: 4, updated: 5, retired: 1 } },
  gates: [{ name: 'money_gate_01', passed: true, detail: null }],
  holds: [],
  datasets: { 'fec-cm': { edition: '2026-11-15', downloaded_on: '2026-11-15' } },
  two_source_fields: null,
  notices: { deadline_changed: 0, new_candidacies: 0 },
  matched_at: null,
  match: null,
  files: { 'money_receipts/': SHA },
  parts_loaded: ['money_receipts/'],
  pending_filings: 0,
  race_downgrades: 0,
  overrides_retired: 0,
  report_resolutions: 0,
  holds_orphaned: 0,
};

describe('KindManifestSchema', () => {
  it('a money manifest parses', () => {
    expect(KindManifestSchema.safeParse(MANIFEST).success).toBe(true);
  });

  it('versions: a sample version parses in a manifest and fails in a pointer; a full version fails both', () => {
    const sample = `sample-${VERSION}`;
    expect(KindManifestSchema.safeParse({ ...MANIFEST, version: sample }).success).toBe(true);
    expect(
      KindPointerSchema.safeParse({
        ...POINTER,
        version: sample,
        manifest: `bundles/${sample}/manifest.json`,
      }).success,
    ).toBe(false);
    const full = '20261116T120000Z-full';
    expect(KindManifestSchema.safeParse({ ...MANIFEST, version: full }).success).toBe(false);
    expect(
      KindPointerSchema.safeParse({
        ...POINTER,
        version: full,
        manifest: `bundles/${full}/manifest.json`,
      }).success,
    ).toBe(false);
  });

  it('revision floor: schema_revision 4 fails', () => {
    expect(KindManifestSchema.safeParse({ ...MANIFEST, schema_revision: 4 }).success).toBe(false);
  });

  it('a file outside the kinds fails', () => {
    const files = [...MANIFEST.files, { ...MANIFEST.files[0], name: 'offices' }];
    expect(KindManifestSchema.safeParse({ ...MANIFEST, files }).success).toBe(false);
  });
});

describe('KindPointerSchema', () => {
  it('a pointer parses', () => {
    expect(KindPointerSchema.safeParse(POINTER).success).toBe(true);
  });

  it('pointer agreement: a manifest of another version fails', () => {
    const result = KindPointerSchema.safeParse({
      ...POINTER,
      manifest: 'bundles/20261115T120000Z-money/manifest.json',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.message)).toEqual([
      'pointer kind, version and manifest disagree',
    ]);
  });

  it('a kind that disagrees with the version fails', () => {
    expect(KindPointerSchema.safeParse({ ...POINTER, kind: 'records' }).success).toBe(false);
  });
});

describe('KindBundleStatsSchema', () => {
  it('stats: a complete money stats object parses', () => {
    expect(KindBundleStatsSchema.safeParse(STATS).success).toBe(true);
  });

  it('a geometry version or an extra key fails', () => {
    expect(
      KindBundleStatsSchema.safeParse({ ...STATS, geometry_version: '20261116T120000Z-geometry' })
        .success,
    ).toBe(false);
    expect(KindBundleStatsSchema.safeParse({ ...STATS, extra: 1 }).success).toBe(false);
  });

  it('notices other than zero fail', () => {
    expect(
      KindBundleStatsSchema.safeParse({
        ...STATS,
        notices: { deadline_changed: 1, new_candidacies: 0 },
      }).success,
    ).toBe(false);
  });
});
