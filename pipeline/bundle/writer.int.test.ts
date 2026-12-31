import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  BDistrictFallbackSchema,
  BDistrictRegistrationSchema,
  BDistrictSchema,
  BElectionSchema,
  BElectorContestSchema,
  BFieldReportResolutionSchema,
  BFilingSchema,
  BFilingTrackSchema,
  BFormSchema,
  BGeometrySchema,
  BGivenNameAliasSchema,
  BJurisdictionSchema,
  BOfficePayYearSchema,
  BOfficePowerSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPartySchema,
  BPersonAliasSchema,
  BPersonSchema,
  BPowerPhrasesSchema,
  BResultSchema,
  BSearchSynonymSchema,
  BUNDLE_SCHEMA_REVISION,
  BZipCentroidSchema,
  BundleManifestSchema,
  BundlePointerSchema,
  personSlug,
} from '@citizenrun/shared';
import type {
  BElection,
  BElectorContest,
  BFiling,
  BFilingTrack,
  BForm,
  BOffice,
  BOfficeholder,
  BResult,
  BundleManifest,
} from '@citizenrun/shared';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { ZZ_RULES_IMPLAUSIBLE } from '../__fixtures__/s05/zz-rules-implausible.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { loadParties } from '../lib/data-files.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { NoticeRow } from '../extract/stage6-files.ts';
import { FIELD_REPORT_STATE_KEY, FieldReportStateSchema } from '../extract/field-reports.ts';
import type { FieldReportRecord } from '../extract/field-reports.ts';
import type { Fact } from '../lib/facts.ts';
import { StageMetaSchema, readStageMeta, runStage } from '../lib/runner.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { datasetFact } from '../filings/cross-check.ts';
import { runFilings } from '../filings/run.ts';
import {
  metaFileName,
  readPublished,
  readSourceRows,
  readSourceSnapshot,
  rowsSha256,
  sortFilings,
  sourceFileKey,
} from '../filings/state-files.ts';
import { FilingFetchError } from '../filings/types.ts';
import type { FilingAdapter } from '../filings/types.ts';
import {
  FIXTURE_LIST_URL,
  fakeAdapter,
  filingsRunContext,
  fixtureParsedFiling,
} from '../testing/filings.ts';
import { jurisdiction } from './testing/rows.ts';
import { loadSlugRegistry, saveSlugRegistry } from '../lib/slug.ts';
import { OfficeRefRowSchema } from '../stages/shared/office-ref.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { FULL_FILES } from './assemble.ts';
import { CoverageStatsSchema, PARTY_COUNTERS } from './coverage.ts';
import { PROMOTE_FILE, PromoteArtifactSchema } from './promote-artifact.ts';
import type { PromoteArtifact } from './promote-artifact.ts';
import {
  ZZ_TEMPLATE_FIXTURE,
  fixtureStage,
  rewriteStageOutput,
  writeZzNationOutputs,
  writeZzStageOutputs,
  zzBundleDeps,
  zzContext,
  zzTemplatesDir,
} from './testing/zz-outputs.ts';
import { runBundle } from './writer.ts';
import type { BundleDeps } from './writer.ts';

const FILE_SCHEMAS: Readonly<Record<string, z.ZodType>> = {
  jurisdictions: BJurisdictionSchema,
  districts: BDistrictSchema,
  district_fallbacks: BDistrictFallbackSchema,
  offices: BOfficeSchema,
  office_powers: BOfficePowerSchema,
  elections: BElectionSchema,
  filing_tracks: BFilingTrackSchema,
  people: BPersonSchema,
  person_aliases: BPersonAliasSchema,
  officeholders: BOfficeholderSchema,
  given_name_aliases: BGivenNameAliasSchema,
};
const ELEVEN = Object.keys(FILE_SCHEMAS);
const T1 = '2026-11-26T16:00:00.000Z';
const T2 = '2026-11-26T16:00:01.000Z';
const T3 = '2026-11-26T16:00:02.000Z';

async function writeLoader(bucket: DataBucket, value: Record<string, unknown>): Promise<void> {
  await bucket.putBytes(
    bucketKeys.loaderInfo(),
    Buffer.from(JSON.stringify(value)),
    'application/json',
  );
}

const LOADER = { schema_version: 1, schema_revision: 0, updated_at: '2026-11-26T14:00:00.000Z' };

async function setup(): Promise<{ bucket: DataBucket; deps: BundleDeps }> {
  const { bucket } = await getTestBucket('data');
  await writeZzStageOutputs(bucket);
  await writeLoader(bucket, LOADER);
  return { bucket, deps: zzBundleDeps(await zzTemplatesDir()) };
}

async function context(bucket: DataBucket, at: string) {
  return zzContext(bucket, new Date(at), testRunId());
}

async function keys(bucket: DataBucket, prefix: string): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list(prefix)) out.push(info.key);
  return out.sort();
}

async function json(bucket: DataBucket, key: string): Promise<unknown> {
  const bytes = await bucket.getBytes(key);
  expect(bytes).not.toBeNull();
  return JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8'));
}

async function manifestOf(bucket: DataBucket, version: string): Promise<BundleManifest> {
  return BundleManifestSchema.parse(await json(bucket, `bundles/${version}/manifest.json`));
}

async function expectNothingPublished(bucket: DataBucket): Promise<void> {
  expect(await keys(bucket, 'bundles/')).toEqual([bucketKeys.loaderInfo()]);
  expect(await keys(bucket, 'reports/')).toEqual([]);
}

async function bundleRows<T>(
  bucket: DataBucket,
  version: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const bytes = await bucket.getBytes(`bundles/${version}/${name}.ndjson.gz`);
  return gunzipSync(bytes ?? new Uint8Array())
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => schema.parse(JSON.parse(line)));
}

const TRACK_ORDER = ['nonpartisan', 'party_primary', 'independent', 'write_in', 'incumbent'];

/** Writes a complete s06-extract output for ZZ with the given rows and extraction check. */
async function writeExtract(
  bucket: DataBucket,
  at: string,
  rows: { facts: Fact[]; notices: NoticeRow[] },
  detail: string,
): Promise<void> {
  const module = fixtureStage(
    's06-extract',
    'ZZ',
    { facts: rows.facts, notices: rows.notices, holders: [] },
    { checks: [{ name: 'extraction', passed: true, detail }] },
  );
  const result = await runStage(module, await context(bucket, at), ['ZZ'], { dryRun: false });
  expect(result.exitCode).toBe(0);
}

const FULL = { kind: 'full', dryRun: false, states: 'all' } as const;
const NO_RERUN = { kind: 'full', dryRun: false, states: [] } as const;

beforeEach(async () => {
  await resetStorage();
});

describe('the bundle writer', () => {
  it('recovers a stale calendar in-process and stops only when recovery fails with no accepted edition', async () => {
    const { bucket, deps } = await setup();
    const ctx = await context(bucket, T1);
    // Change the file hash without changing the fixture rows' meaning.
    await rewriteStageOutput(ctx, 's02-known', 'ZZ', { office_refs: (rows) => rows.reverse() });
    const stream = vi.spyOn(ctx.bucket, 'getStream');
    const failingRecovery = {
      ...deps,
      runStage: () => Promise.resolve({ failedChecks: ['stage_error'] }),
    };
    expect(await runBundle(ctx, NO_RERUN, failingRecovery)).toEqual({
      status: 'stopped',
      reason: 'checks_failed',
      failed: [
        'stage_error:ZZ',
        'calendar_stale:ZZ:s02-known/s04-expand',
        'calendar_stale:ZZ:s02-known/s05-deadlines',
      ],
    });
    expect(stream.mock.calls.some(([key]) => key.endsWith('.ndjson.gz'))).toBe(false);
    stream.mockRestore();
    await expectNothingPublished(bucket);
    expect((await runBundle(await context(bucket, T2), NO_RERUN, deps)).status).toBe('published');
  });

  it('writes every file, the manifest and the pointers', async () => {
    const { bucket, deps } = await setup();
    const result = await runBundle(await context(bucket, T1), FULL, deps);
    expect(result).toEqual({
      status: 'published',
      fullVersion: '20261126T160000Z-full',
      geometryVersion: '20261126T160000Z-geometry',
    });
    const version = '20261126T160000Z-full';
    const files = await keys(bucket, `bundles/${version}/`);
    expect(files).toEqual(
      [
        ...ELEVEN.map((name) => `bundles/${version}/${name}.ndjson.gz`),
        `bundles/${version}/ATTRIBUTION.md`,
        `bundles/${version}/manifest.json`,
      ].sort(),
    );
    const manifest = await manifestOf(bucket, version);
    expect(manifest.kind).toBe('full');
    expect(manifest.states).toEqual(['ZZ']);
    expect(manifest.geometry_version).toBe('20261126T160000Z-geometry');
    expect(manifest.checks.every((check) => check.passed)).toBe(true);
    expect(manifest.checks.map((c) => c.name)).toEqual(
      expect.arrayContaining([
        'rules_fixtures',
        'template_valid:ZZ',
        'rules_plausible:ZZ',
        'personal_data',
        'referential_integrity',
        'listing_header',
        'unit_counts',
        'join_rate',
        'geometry_valid:ZZ',
        'slug_unique',
      ]),
    );
    expect(manifest.coverage_path).toBe(`../../reports/coverage/${version}.json`);
    expect(Object.keys(manifest.datasets)).toEqual(
      expect.arrayContaining(['census-gus', 'tiger', 'eia861', 'irs990', 'openstates']),
    );
    expect(manifest.assets.length).toBeGreaterThan(0);
    for (const asset of manifest.assets) {
      expect(asset.path).toMatch(/^\.\.\/\.\.\/assets\/photos\/[0-9a-f]{64}\.jpg$/);
      expect(await bucket.head(asset.path.slice('../../'.length))).not.toBeNull();
    }
    let offices = 0;
    for (const file of manifest.files) {
      const bytes = await bucket.getBytes(`bundles/${version}/${file.path}`);
      const schema = FILE_SCHEMAS[file.name];
      expect(schema).toBeDefined();
      const lines = gunzipSync(bytes ?? new Uint8Array())
        .toString('utf8')
        .split('\n')
        .filter((l) => l !== '');
      expect(lines).toHaveLength(file.rows);
      for (const line of lines) schema?.parse(JSON.parse(line));
      if (file.name === 'offices') offices = lines.length;
    }
    expect(offices).toBeGreaterThan(0);
    const geometry = await manifestOf(bucket, '20261126T160000Z-geometry');
    expect(geometry.files.map((f) => f.path)).toEqual([
      'geometry/ZZ.ndjson.gz',
      'zip_centroids.ndjson.gz',
    ]);
    const zip = await bucket.getBytes('bundles/20261126T160000Z-geometry/zip_centroids.ndjson.gz');
    BZipCentroidSchema.parse(
      JSON.parse(
        gunzipSync(zip ?? new Uint8Array())
          .toString('utf8')
          .split('\n')[0] ?? '',
      ),
    );
    const geoLines = gunzipSync(
      (await bucket.getBytes('bundles/20261126T160000Z-geometry/geometry/ZZ.ndjson.gz')) ??
        new Uint8Array(),
    )
      .toString('utf8')
      .split('\n')
      .filter((l) => l !== '');
    for (const line of geoLines) BGeometrySchema.parse(JSON.parse(line));
    expect(BundlePointerSchema.parse(await json(bucket, 'bundles/index/full.json'))).toMatchObject({
      kind: 'full',
      version,
    });
    expect(
      BundlePointerSchema.parse(await json(bucket, 'bundles/index/geometry.json')),
    ).toMatchObject({ kind: 'geometry', version: '20261126T160000Z-geometry' });
    const coverage = CoverageStatsSchema.parse(
      await json(bucket, `reports/coverage/${version}.json`),
    );
    expect(coverage.states['ZZ']?.template).toBe('valid');
    // The registries hold every office ref and person of the bundle.
    const refs =
      (await loadStageRows(
        await context(bucket, T1),
        's02-known',
        'ZZ',
        'office_refs',
        OfficeRefRowSchema,
      )) ?? [];
    const registry = await loadSlugRegistry(bucket, 'offices');
    for (const ref of refs) expect(registry.get(ref.identity)).toBe(ref.slug);
  });

  it('the same stage outputs give byte-identical files', async () => {
    const { bucket, deps } = await setup();
    const first = await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const second = await runBundle(await context(bucket, T2), NO_RERUN, deps);
    expect(first.status).toBe('published');
    expect(second).toEqual({
      status: 'published',
      fullVersion: '20261126T160001Z-full',
      geometryVersion: null,
    });
    for (const name of [...ELEVEN.map((n) => `${n}.ndjson.gz`), 'ATTRIBUTION.md']) {
      const a = await bucket.getBytes(`bundles/20261126T160000Z-full/${name}`);
      const b = await bucket.getBytes(`bundles/20261126T160001Z-full/${name}`);
      if (name === 'ATTRIBUTION.md') {
        // The attribution names the version; everything else is the same.
        expect(
          Buffer.from(b ?? [])
            .toString()
            .replace('20261126T160001Z', '20261126T160000Z'),
        ).toBe(Buffer.from(a ?? []).toString());
      } else {
        expect(Buffer.from(a ?? []).equals(Buffer.from(b ?? []))).toBe(true);
      }
    }
    const strip = (m: BundleManifest) => {
      const rest: Record<string, unknown> = { ...m };
      for (const key of ['version', 'created_at', 'geometry_version', 'coverage_path']) {
        Reflect.deleteProperty(rest, key);
      }
      return rest;
    };
    expect(strip(await manifestOf(bucket, '20261126T160001Z-full'))).toEqual(
      strip(await manifestOf(bucket, '20261126T160000Z-full')),
    );
  });

  it('a person row containing 123 Main Street is left out, with what names it, and counted', async () => {
    const { bucket, deps } = await setup();
    const at = await context(bucket, T1);
    // Stage 9 re-emits the stage 2 people with their photos, so the name changes in both.
    const rename = (rows: Record<string, unknown>[]) =>
      rows.map((row) =>
        row['source_key'] === 'bioguide:Z000001'
          ? { ...row, name: 'Fixture 123 Main Street' }
          : row,
      );
    await rewriteStageOutput(at, 's02-known', 'ZZ', { people: rename });
    await rewriteStageOutput(at, 's09-people', 'ZZ', { people: rename });
    const { lines, log } = captureLogger();
    const result = await runBundle({ ...at, log }, FULL, deps);
    expect(result.status).toBe('published');
    const version = '20261126T160000Z-full';
    const people = await bundleRows(bucket, version, 'people', BPersonSchema);
    expect(people.length).toBeGreaterThan(0);
    const holders = await bundleRows(bucket, version, 'officeholders', BOfficeholderSchema);
    for (const row of [...people, ...holders]) {
      expect(JSON.stringify(row)).not.toContain('Z000001');
    }
    for (const key of await keys(bucket, `bundles/${version}/`)) {
      const bytes = Buffer.from((await bucket.getBytes(key)) ?? new Uint8Array());
      const text = key.endsWith('.gz')
        ? gunzipSync(bytes).toString('utf8')
        : bytes.toString('utf8');
      expect(text, key).not.toContain('Main Street');
    }
    expect(lines.some((line) => line.raw.includes('Main Street'))).toBe(false);
    const { checks } = await manifestOf(bucket, version);
    expect(checks.find((check) => check.name === 'rows_cut')).toEqual({
      name: 'rows_cut',
      passed: true,
      detail:
        'officeholders row gone with another: 1; people row with personal data: 1; ' +
        'person_aliases row gone with another: 1',
    });
  });

  it('a day that does not exist costs the day or the row, never the edition', async () => {
    const { bucket, deps } = await setup();
    const at = await context(bucket, T1);
    const known = await loadStageRows(at, 's09-people', 'ZZ', 'officeholders', BOfficeholderSchema);
    const [left, kept] = known ?? [];
    if (left === undefined || kept === undefined) expect.fail('no two holders');
    const change = (rows: Record<string, unknown>[]) =>
      rows.map((row) => {
        if (row['source_key'] === left.source_key) return { ...row, until: '2025-02-31' };
        return row['source_key'] === kept.source_key ? { ...row, since: '2025-02-31' } : row;
      });
    await rewriteStageOutput(at, 's02-known', 'ZZ', { officeholders: change });
    await rewriteStageOutput(at, 's09-people', 'ZZ', { officeholders: change });
    expect((await runBundle(at, NO_RERUN, deps)).status).toBe('published');
    const version = '20261126T160000Z-full';
    const holders = await bundleRows(bucket, version, 'officeholders', BOfficeholderSchema);
    expect(holders.map((row) => row.source_key)).not.toContain(left.source_key);
    expect(holders.find((row) => row.source_key === kept.source_key)?.since).toBeNull();
    expect((await manifestOf(bucket, version)).checks).toContainEqual({
      name: 'rows_cut',
      passed: true,
      detail:
        'officeholders day that does not exist: 1; officeholders row whose day does not exist: 1',
    });
  });

  it('a dangling district_key fails integrity', async () => {
    const { bucket, deps } = await setup();
    const ctx = await context(bucket, T1);
    await rewriteStageOutput(ctx, 's02-known', 'ZZ', {
      offices: (rows) =>
        rows.map((row, i) => (i === 0 ? { ...row, district_key: 'tiger:county:99999' } : row)),
    });
    const { lines, log } = captureLogger();
    const result = await runBundle({ ...ctx, log }, FULL, deps);
    expect(result).toMatchObject({
      status: 'stopped',
      reason: 'checks_failed',
      failed: ['referential_integrity'],
    });
    await expectNothingPublished(bucket);
    const stopped = lines.find((line) => line.parsed['event'] === 'bundle.stopped');
    expect(stopped?.parsed).toMatchObject({
      reason: 'checks_failed',
      failed: ['referential_integrity'],
      checks: [{ check: 'referential_integrity', count: 1, kinds: { 'offices.district_key': 1 } }],
    });
    expect(stopped?.raw).not.toContain('tiger:county:99999');
    // Each step says so when it starts, so the last one named is where the run stopped.
    expect(
      lines
        .filter((line) => line.parsed['event'] === 'bundle.step')
        .map((line) => line.parsed['step']),
    ).toEqual(['rules_fixtures', 'loader', 'state_stages', 'assembly', 'checks']);
  });

  it('the manifest is written after every file and the pointer after the manifest', async () => {
    const { bucket, deps } = await setup();
    const puts: string[] = [];
    const recording: DataBucket = {
      ...bucket,
      putBytes: (key, body, type) => {
        puts.push(key);
        return bucket.putBytes(key, body, type);
      },
      putJson: (key, value, schema) => {
        puts.push(key);
        return bucket.putJson(key, value, schema);
      },
      putStream: (key, body, type) => {
        puts.push(key);
        return bucket.putStream(key, body, type);
      },
    };
    const ctx = { ...(await context(bucket, T1)), bucket: recording };
    expect((await runBundle(ctx, NO_RERUN, deps)).status).toBe('published');
    const bundlePuts = puts.filter(
      (key) => key.startsWith('bundles/') || key.startsWith('reports/'),
    );
    const g = 'bundles/20261126T160000Z-geometry/';
    const f = 'bundles/20261126T160000Z-full/';
    expect(bundlePuts).toEqual([
      `${g}geometry/ZZ.ndjson.gz`,
      `${g}zip_centroids.ndjson.gz`,
      `${g}ATTRIBUTION.md`,
      `${g}manifest.json`,
      ...ELEVEN.map((name) => `${f}${name}.ndjson.gz`),
      `${f}ATTRIBUTION.md`,
      'reports/coverage/20261126T160000Z-full.json',
      `${f}manifest.json`,
      'bundles/index/geometry.json',
      'bundles/index/full.json',
    ]);
  });

  it('no loader.json stops with loader_missing and writes nothing under bundles/', async () => {
    const { bucket, deps } = await setup();
    await bucket.delete([bucketKeys.loaderInfo()]);
    expect(await runBundle(await context(bucket, T1), FULL, deps)).toEqual({
      status: 'stopped',
      reason: 'loader_missing',
      failed: [],
    });
    expect(await keys(bucket, 'bundles/')).toEqual([]);
  });

  it('an invalid loader.json reads as absent', async () => {
    const { bucket, deps } = await setup();
    await writeLoader(bucket, { schema_version: 1, schema_revision: 'zero' });
    const { lines, log } = captureLogger();
    const ctx = { ...(await context(bucket, T1)), log };
    expect(await runBundle(ctx, FULL, deps)).toMatchObject({
      status: 'stopped',
      reason: 'loader_missing',
    });
    await expectNothingPublished(bucket);
    expect(lines.some((line) => line.parsed['event'] === 'index_file.invalid')).toBe(true);
  });

  it('an older loader stops with loader_too_old', async () => {
    const { bucket, deps } = await setup();
    const ctx = await context(bucket, T1);
    expect(await runBundle(ctx, FULL, { ...deps, writerRevision: 1 })).toMatchObject({
      status: 'stopped',
      reason: 'loader_too_old',
    });
    await writeLoader(bucket, { ...LOADER, schema_version: 2 });
    expect(await runBundle(ctx, FULL, deps)).toMatchObject({
      status: 'stopped',
      reason: 'loader_too_old',
    });
    await expectNothingPublished(bucket);
  });

  it('a failing rules fixture blocks the bundle', async () => {
    const { bucket, deps } = await setup();
    const failing = {
      ...deps,
      runRulesFixtures: () => Promise.resolve({ passed: false, detail: 'exit=1' }),
    };
    expect(await runBundle(await context(bucket, T1), FULL, failing)).toEqual({
      status: 'stopped',
      reason: 'rules_fixtures',
      failed: ['rules_fixtures'],
    });
    await expectNothingPublished(bucket);
  });

  it('a failing template blocks the bundle', async () => {
    const { bucket } = await setup();
    const text = (await readFile(ZZ_TEMPLATE_FIXTURE, 'utf8')).replace(
      'power: zoning-land-use',
      'power: zz-not-a-power',
    );
    const deps = zzBundleDeps(await zzTemplatesDir(text));
    const result = await runBundle(await context(bucket, T1), FULL, deps);
    expect(result).toMatchObject({ status: 'stopped', reason: 'checks_failed' });
    expect(result.status === 'stopped' ? result.failed : []).toContain('template_valid:ZZ');
    await expectNothingPublished(bucket);
  });

  it('an implausible rule blocks the bundle', async () => {
    const { bucket } = await setup();
    // The implausible rule is on the nonpartisan track. A two-year fire board is elected at each
    // odd-year general, so it has contests for the rule to act on; with the fixture's four-year term
    // no source gives its years and it has none (D-923).
    const text = (await readFile(ZZ_TEMPLATE_FIXTURE, 'utf8')).replace(
      `          value: 4
          source_url: https://example.test/zz/code
          quote: 'Fixture text: fire commissioners serve terms of four years.'`,
      `          value: 2
          source_url: https://example.test/zz/code
          quote: 'Fixture text: fire commissioners serve terms of two years.'`,
    );
    const deps = zzBundleDeps(await zzTemplatesDir(text), { rules: ZZ_RULES_IMPLAUSIBLE });
    const result = await runBundle(await context(bucket, T1), FULL, deps);
    expect(result).toMatchObject({ status: 'stopped', reason: 'checks_failed' });
    expect(result.status === 'stopped' ? result.failed : []).toContain('rules_plausible:ZZ');
    await expectNothingPublished(bucket);
  });

  it("a collision of a person's slug fails slug_unique", async () => {
    const { bucket, deps } = await setup();
    const ctx = await context(bucket, T1);
    const people = (await loadStageRows(ctx, 's02-known', 'ZZ', 'people', BPersonSchema)) ?? [];
    const taken = people[0]?.slug ?? '';
    expect(taken).not.toBe('');
    await saveSlugRegistry(bucket, 'people', new Map([['bioguide:Z999999', taken]]));
    const { lines, log } = captureLogger();
    const result = await runBundle({ ...ctx, log }, NO_RERUN, deps);
    expect(result).toEqual({ status: 'stopped', reason: 'checks_failed', failed: ['slug_unique'] });
    await expectNothingPublished(bucket);
    expect([...(await loadSlugRegistry(bucket, 'people')).keys()]).toEqual(['bioguide:Z999999']);
    // The stopped line counts the failures by slug kind and never names a person's slug.
    const stopped = lines.find((line) => line.parsed['event'] === 'bundle.stopped');
    expect(stopped?.parsed).toMatchObject({
      reason: 'checks_failed',
      failed: ['slug_unique'],
      checks: [{ check: 'slug_unique', count: 1, kinds: { 'people.taken': 1 } }],
    });
    expect(stopped?.raw).not.toContain(taken);
  });

  it("an office's slug collision leaves the office out with an alarm", async () => {
    const { bucket, deps } = await setup();
    const ctx = await context(bucket, T1);
    const refs =
      (await loadStageRows(ctx, 's02-known', 'ZZ', 'office_refs', OfficeRefRowSchema)) ?? [];
    const taken = refs[0]?.slug ?? '';
    expect(taken).not.toBe('');
    await saveSlugRegistry(
      bucket,
      'offices',
      new Map([['state:ZZ|another-office|state:ZZ', taken]]),
    );
    const { lines, log } = captureLogger();
    const result = await runBundle({ ...ctx, log }, NO_RERUN, deps);
    expect(result.status).toBe('published');
    const alarms = lines.filter((line) => line.parsed['event'] === 'bundle.office_left_out_alarm');
    expect(alarms.map((line) => line.parsed)).toMatchObject([
      { slug: taken.replaceAll('-', ' '), held_by: 'state:ZZ|another office|state:ZZ' },
    ]);
    const offices = await bundleRows(bucket, '20261126T160000Z-full', 'offices', BOfficeSchema);
    expect(offices.length).toBeGreaterThan(0);
    expect(offices.some((office) => office.slug === taken)).toBe(false);
    const registry = await loadSlugRegistry(bucket, 'offices');
    expect(registry.get('state:ZZ|another-office|state:ZZ')).toBe(taken);
    expect(registry.has(refs[0]?.identity ?? '')).toBe(false);
  });

  it('a registered person whose source adds a middle initial keeps its slug', async () => {
    const { bucket, deps } = await setup();
    const first = await runBundle(await context(bucket, T1), NO_RERUN, deps);
    expect(first.status).toBe('published');
    const registered = (await loadSlugRegistry(bucket, 'people')).get('bioguide:Z000001');
    expect(registered).toBeDefined();
    // The key stays (it is frozen on the first and last name); the name a stage writes now makes
    // another slug, as a roster page that adds a middle initial does.
    const ctx = await context(bucket, T2);
    const rename = (rows: Record<string, unknown>[]) =>
      rows.map((row) =>
        row['source_key'] === 'bioguide:Z000001'
          ? {
              ...row,
              name: 'Fixture Q. Person',
              middle_name: 'Q.',
              slug: personSlug('Fixture Q. Person', 'bioguide:Z000001'),
            }
          : row,
      );
    await rewriteStageOutput(ctx, 's02-known', 'ZZ', { people: rename });
    await rewriteStageOutput(ctx, 's09-people', 'ZZ', { people: rename });
    const { lines, log } = captureLogger();
    const second = await runBundle({ ...ctx, log }, NO_RERUN, deps);
    expect(second).toMatchObject({ status: 'published', fullVersion: '20261126T160001Z-full' });
    const people = await bundleRows(bucket, '20261126T160001Z-full', 'people', BPersonSchema);
    const renamed = people.find((p) => p.source_key === 'bioguide:Z000001');
    expect(renamed?.name).toBe('Fixture Q. Person');
    expect(renamed?.slug).toBe(registered);
    expect((await loadSlugRegistry(bucket, 'people')).get('bioguide:Z000001')).toBe(registered);
    const kept = lines.find((line) => line.parsed['event'] === 'bundle.person_slugs_kept');
    expect(kept?.parsed).toMatchObject({ kept: 1 });
  });

  it('a geometry bundle is written only on change', async () => {
    const { bucket, deps } = await setup();
    const v1 = await runBundle(await context(bucket, T1), NO_RERUN, deps);
    expect(v1).toMatchObject({ geometryVersion: '20261126T160000Z-geometry' });
    const v2 = await runBundle(await context(bucket, T2), NO_RERUN, deps);
    expect(v2).toMatchObject({ geometryVersion: null });
    expect((await manifestOf(bucket, '20261126T160001Z-full')).geometry_version).toBe(
      '20261126T160000Z-geometry',
    );
    expect(await keys(bucket, 'bundles/20261126T160001Z-geometry/')).toEqual([]);

    const ctx = await context(bucket, T3);
    await rewriteStageOutput(ctx, 's01-base', 'ZZ', {
      geometry: (rows) =>
        rows.map((row, i) => (i === 0 ? { ...row, label_point: [-79.25, 35.25] } : row)),
    });
    const v3 = await runBundle(ctx, NO_RERUN, deps);
    expect(v3).toMatchObject({ geometryVersion: '20261126T160002Z-geometry' });
    const third = await manifestOf(bucket, '20261126T160002Z-geometry');
    const first = await manifestOf(bucket, '20261126T160000Z-geometry');
    const zipBefore = first.files.find((f) => f.name === 'zip_centroids');
    expect(third.files.find((f) => f.name === 'zip_centroids')).toEqual({
      ...zipBefore,
      path: '../20261126T160000Z-geometry/zip_centroids.ndjson.gz',
    });
    expect(third.files.find((f) => f.name === 'geometry')?.path).toBe('geometry/ZZ.ndjson.gz');
    expect(await keys(bucket, 'bundles/20261126T160002Z-geometry/')).toEqual([
      'bundles/20261126T160002Z-geometry/ATTRIBUTION.md',
      'bundles/20261126T160002Z-geometry/geometry/ZZ.ndjson.gz',
      'bundles/20261126T160002Z-geometry/manifest.json',
    ]);
    expect((await manifestOf(bucket, '20261126T160002Z-full')).geometry_version).toBe(
      '20261126T160002Z-geometry',
    );
  });

  it('--kind geometry with no change is unchanged', async () => {
    const { bucket, deps } = await setup();
    const geometry = { kind: 'geometry', dryRun: false, states: 'all' } as const;
    expect(await runBundle(await context(bucket, T1), geometry, deps)).toEqual({
      status: 'published',
      fullVersion: null,
      geometryVersion: '20261126T160000Z-geometry',
    });
    expect(await runBundle(await context(bucket, T2), geometry, deps)).toEqual({
      status: 'unchanged',
    });
    expect(await keys(bucket, 'bundles/20261126T160000Z-full/')).toEqual([]);
    expect(await keys(bucket, 'pipeline-state/slugs/')).toEqual([]);
  });

  it('every bundle contains ATTRIBUTION.md', async () => {
    const { bucket, deps } = await setup();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    for (const folder of ['20261126T160000Z-full', '20261126T160000Z-geometry']) {
      const text = Buffer.from(
        (await bucket.getBytes(`bundles/${folder}/ATTRIBUTION.md`)) ?? [],
      ).toString('utf8');
      expect(text).toContain('# Data attribution');
      expect(text).toContain('Creative Commons Attribution 4.0 International licence (CC BY 4.0)');
      expect(text).toContain('Photos and other third-party media are outside the data licence');
      expect(text).toContain(folder);
    }
  });

  it('a dry run writes nothing', async () => {
    const { bucket, deps } = await setup();
    const before = await keys(bucket, '');
    const result = await runBundle(
      await context(bucket, T1),
      { kind: 'full', dryRun: true, states: 'all' },
      deps,
    );
    expect(result).toMatchObject({ status: 'published', fullVersion: '20261126T160000Z-full' });
    expect(await keys(bucket, 'bundles/')).toEqual([bucketKeys.loaderInfo()]);
    expect(await keys(bucket, 'pipeline-state/slugs/')).toEqual(
      before.filter((k) => k.startsWith('pipeline-state/slugs/')),
    );
  });

  it('a bundle with stage 6 outputs carries a both-basis track, a conflict and a page fact, and passes every check', async () => {
    const { bucket, deps } = await setup();
    const ctx = await context(bucket, T1);
    const elections =
      (await loadStageRows(ctx, 's04-expand', 'ZZ', 'elections', BElectionSchema)) ?? [];
    const tracks =
      (await loadStageRows(ctx, 's05-deadlines', 'ZZ', 'filing_tracks', BFilingTrackSchema)) ?? [];
    const offices = (await loadStageRows(ctx, 's04-expand', 'ZZ', 'offices', BOfficeSchema)) ?? [];
    const refs =
      (await loadStageRows(ctx, 's04-expand', 'ZZ', 'office_refs', OfficeRefRowSchema)) ?? [];
    // An upcoming general election whose first track has a computed closing date, per office: the
    // track an office notice for that date settles.
    const targets: { election: BElection; track: BFilingTrack }[] = [];
    for (const election of [...elections].sort((a, b) => (a.source_key < b.source_key ? -1 : 1))) {
      if (election.kind !== 'general' || election.election_date < '2026-11-26') continue;
      if (targets.some((t) => t.election.office_key === election.office_key)) continue;
      const sameDay = elections.filter(
        (e) => e.office_key === election.office_key && e.election_date === election.election_date,
      );
      if (sameDay.some((e) => e.kind !== 'general')) continue;
      const own = tracks.filter((t) => t.election_key === election.source_key);
      const first = TRACK_ORDER.map((kind) => own.find((t) => t.track === kind)).find(
        (t) => t !== undefined,
      );
      if (first?.closes_on !== null && first !== undefined) {
        targets.push({ election, track: first });
      }
    }
    const [matched, conflicted] = targets;
    expect(matched).toBeDefined();
    expect(conflicted).toBeDefined();
    if (matched === undefined || conflicted === undefined) return;
    const closes = conflicted.track.closes_on ?? '';
    const later = new Date(Date.parse(`${closes}T00:00:00Z`) + 86_400_000)
      .toISOString()
      .slice(0, 10);
    const notice = (target: { election: BElection }, value: string, path: string): NoticeRow => ({
      ref_kind: 'office',
      ref_key: target.election.office_key,
      unit_sha256: 'a'.repeat(64),
      url: `https://example.test/zz/clerk/${path}`,
      field: 'filing_closes',
      value,
      election_date: target.election.election_date,
      evidence_kind: 'notice',
      quote: 'Fixture notice quote.',
      checked_at: '2026-11-20T00:00:00.000Z',
    });
    const payless = offices.find(
      (o: BOffice) =>
        o.pay_annual_cents === null &&
        o.pay_amount_cents === null &&
        refs.find((r) => r.slug === o.slug)?.pay_range === null,
    );
    expect(payless).toBeDefined();
    const pageUrl = 'https://example.test/zz/county/pay';
    const fact: Fact = {
      table: 'offices',
      key: payless?.slug ?? '',
      field: 'pay_annual_cents',
      value: 1_200_000,
      origin: 's06-extract',
      evidence: {
        kind: 'page',
        value: 1_200_000,
        source_url: pageUrl,
        quote: 'Each member is paid $12,000 a year.',
        rule_citation: null,
        checked_at: '2026-11-20T00:00:00.000Z',
      },
    };
    await writeExtract(
      bucket,
      T1,
      {
        facts: [fact],
        notices: [
          notice(matched, matched.track.closes_on ?? '', 'match'),
          notice(conflicted, later, 'later'),
        ],
      },
      'units_extracted=2 units_queued=5 facts=1 notices=2 holders=0',
    );

    const result = await runBundle(await context(bucket, T2), NO_RERUN, deps);
    expect(result).toMatchObject({ status: 'published', fullVersion: '20261126T160001Z-full' });
    const version = '20261126T160001Z-full';
    const manifest = await manifestOf(bucket, version);
    expect(manifest.checks.every((check) => check.passed)).toBe(true);

    const bundleTracks = await bundleRows(bucket, version, 'filing_tracks', BFilingTrackSchema);
    expect(bundleTracks.find((t) => t.source_key === matched.track.source_key)).toMatchObject({
      closes_on: matched.track.closes_on,
      basis: 'both',
      confidence: 'high',
      source_url: 'https://example.test/zz/clerk/match',
      quote: 'Fixture notice quote.',
      rule_citation: matched.track.rule_citation,
    });
    expect(bundleTracks.find((t) => t.source_key === conflicted.track.source_key)).toMatchObject({
      closes_on: closes,
      basis: 'computed',
      confidence: 'low',
    });
    const bundleElections = await bundleRows(bucket, version, 'elections', BElectionSchema);
    expect(
      bundleElections.find((e) => e.source_key === conflicted.election.source_key)
        ?.deadline_conflict,
    ).toEqual([
      {
        track: conflicted.track.track,
        field: 'closes_on',
        computed: { value: closes, rule_citation: conflicted.track.rule_citation },
        scraped: {
          value: later,
          source_url: 'https://example.test/zz/clerk/later',
          quote: 'Fixture notice quote.',
          checked_at: '2026-11-20T00:00:00.000Z',
        },
      },
    ]);
    const bundleOffices = await bundleRows(bucket, version, 'offices', BOfficeSchema);
    const paid = bundleOffices.find((o) => o.slug === payless?.slug);
    expect(paid?.pay_annual_cents).toBe(1_200_000);
    expect(paid?.field_meta['pay_annual_cents']).toMatchObject({
      source_url: pageUrl,
      confidence: 'medium',
    });

    const coverage = CoverageStatsSchema.parse(
      await json(bucket, `reports/coverage/${version}.json`),
    );
    expect(coverage.states['ZZ']?.ai).toEqual({
      units_extracted: 2,
      units_queued: 5,
      budget_exhausted: false,
    });
    expect(coverage.states['ZZ']?.reported).toMatchObject({
      notice_matched: 1,
      deadline_conflict: 1,
    });
  });

  it('a bundle with no stage 6 output is unchanged from before', async () => {
    const { bucket, deps } = await setup();
    const before = await runBundle(await context(bucket, T1), NO_RERUN, deps);
    expect(before.status).toBe('published');
    const coverage = CoverageStatsSchema.parse(
      await json(bucket, 'reports/coverage/20261126T160000Z-full.json'),
    );
    expect(coverage.states['ZZ']?.ai).toEqual({
      units_extracted: 0,
      units_queued: 0,
      budget_exhausted: false,
    });
    // An empty stage 6 output (no key, no findings) changes no byte of any file.
    await writeExtract(
      bucket,
      T1,
      { facts: [], notices: [] },
      'units_extracted=0 units_queued=0 facts=0 notices=0 holders=0',
    );
    expect((await runBundle(await context(bucket, T2), NO_RERUN, deps)).status).toBe('published');
    for (const name of ELEVEN) {
      const a = await bucket.getBytes(`bundles/20261126T160000Z-full/${name}.ndjson.gz`);
      const b = await bucket.getBytes(`bundles/20261126T160001Z-full/${name}.ndjson.gz`);
      expect(Buffer.from(a ?? []).equals(Buffer.from(b ?? []))).toBe(true);
    }
  });
});

// Revision 1: results, phrases and synonyms, and the cash and lean facts.

const LOADER_R1 = { ...LOADER, schema_revision: 1 };
const STAGE_DATASET = { downloaded_on: '2026-11-26' };

function fixtureResult(officeKey: string, date: string, extra: Partial<BResult> = {}): BResult {
  return BResultSchema.parse({
    source_key: `${officeKey}|${date}|general|`,
    office_key: officeKey,
    election_key: null,
    election_date: date,
    kind: 'general',
    party: null,
    turnout_class: 'midterm_general',
    total_votes: 1000,
    winner_votes: 600,
    margin_votes: 200,
    contested: true,
    candidates: [
      { name: 'Fixture Winner', party: null, votes: 600, winner: true },
      { name: 'Fixture Runner', party: null, votes: 400, winner: false },
    ],
    certified: true,
    source_url: 'https://example.test/zz/results',
    checked_at: '2026-11-01T00:00:00.000Z',
    ...extra,
  });
}

type R1Stages = {
  office: BOffice;
  election: BElection;
  holder: BOfficeholder;
  district: string;
  results: BResult[];
};

/** The ZZ stage outputs with stage 7 results, stage 7 cash facts and stage 11 lean facts, and a revision 1 loader. */
async function setupR1(): Promise<{ bucket: DataBucket; deps: BundleDeps; stages: R1Stages }> {
  const { bucket } = await getTestBucket('data');
  await writeZzStageOutputs(bucket);
  await writeLoader(bucket, LOADER_R1);
  const deps = zzBundleDeps(await zzTemplatesDir(), { writerRevision: 1 });
  const ctx = await context(bucket, T1);
  const offices = (await loadStageRows(ctx, 's04-expand', 'ZZ', 'offices', BOfficeSchema)) ?? [];
  const elections =
    (await loadStageRows(ctx, 's04-expand', 'ZZ', 'elections', BElectionSchema)) ?? [];
  const holders =
    (await loadStageRows(ctx, 's02-known', 'ZZ', 'officeholders', BOfficeholderSchema)) ?? [];
  const election = elections.find((row) => row.kind === 'general');
  const office = offices.find((row) => row.slug === election?.office_key);
  const holder = holders.find((row) => row.until === null);
  if (election === undefined || office === undefined || holder === undefined) {
    throw new Error('The ZZ outputs have no general election, office or holder.');
  }
  const results = [
    // Its source_key is the election's: election_key is set to it.
    fixtureResult(office.slug, election.election_date, { kind: election.kind }),
    // An uncertified past result: it gives no election row (a certified one since 2018 would), and
    // the bundle has no election of its key, so election_key is null whatever the stage wrote.
    fixtureResult(office.slug, '2022-11-08', {
      election_key: 'zz-stale-election-key',
      certified: false,
    }),
    // An office that is not in the bundle: left out and counted.
    fixtureResult('zz-fixture-retired-office', '2022-11-08'),
  ];
  results[0] = { ...results[0], source_key: election.source_key } as BResult;
  const district = 'tiger:sldu:99001';
  const checkedAt = '2026-11-20T00:00:00.000Z';
  const write = async (
    stage: 's07-results' | 's07-money' | 's11-lean',
    files: Record<string, readonly Record<string, unknown>[]>,
    datasets: Record<string, { edition: string; downloaded_on: string; source_url: string }>,
  ) => {
    const result = await runStage(fixtureStage(stage, 'ZZ', files, { datasets }), ctx, ['ZZ'], {
      dryRun: false,
    });
    expect(result.exitCode).toBe(0);
  };
  await write(
    's07-results',
    { results, unmapped: [], coverage: [] },
    {
      'medsl-precinct-2024': {
        edition: '2026-05-01',
        ...STAGE_DATASET,
        source_url: 'https://doi.org/10.7910/DVN/NYTPDU',
      },
      'tiger-cd-past:2024': {
        edition: '2024',
        ...STAGE_DATASET,
        source_url: 'https://www2.census.gov/geo/tiger/TIGER2024/CD/',
      },
    },
  );
  const cash: Fact[] = [
    ['cash_on_hand_cents', 12_345_600],
    ['cash_as_of', '2026-09-30'],
    ['cash_source_url', 'https://www.fec.gov/data/candidate/H0ZZ00001/'],
  ].map(([field, value]) => ({
    table: 'officeholders',
    key: holder.source_key,
    field: String(field),
    value: value as string | number,
    evidence: {
      kind: 'dataset',
      value,
      source_url: 'https://www.fec.gov/data/candidate/H0ZZ00001/',
      quote: 'H0ZZ00001 COH_COP 123456.00 CVG_END_DT 09/30/2026',
      rule_citation: null,
      checked_at: checkedAt,
    },
    origin: 's07-money',
  }));
  await write(
    's07-money',
    { facts: cash, coverage: [] },
    {
      'fec-weball:2026': {
        edition: '2026-11-26',
        ...STAGE_DATASET,
        source_url: 'https://www.fec.gov/files/bulk-downloads/2026/weball26.zip',
      },
    },
  );
  const lean: Fact[] = [
    ['lean', 12.5],
    ['lean_basis', 'precinct_2020_county_swing'],
  ].map(([field, value]) => ({
    table: 'districts',
    key: district,
    field: String(field),
    value: value as string | number,
    evidence: {
      kind: 'estimate',
      value,
      source_url: 'https://doi.org/10.7910/DVN/K7760H',
      quote: null,
      rule_citation: null,
      checked_at: checkedAt,
    },
    origin: 's11-lean',
  }));
  await write(
    's11-lean',
    { facts: lean, coverage: [] },
    {
      vest: {
        edition: '2026-10-03',
        ...STAGE_DATASET,
        source_url: 'https://doi.org/10.7910/DVN/K7760H',
      },
    },
  );
  return { bucket, deps, stages: { office, election, holder, district, results } };
}

const R1_FILES = [...ELEVEN, 'results', 'power_phrases', 'search_synonyms'];

describe('the bundle writer at revision 1', () => {
  it('a revision 1 bundle writes results, power_phrases and search_synonyms', async () => {
    const { bucket, deps } = await setupR1();
    const result = await runBundle(await context(bucket, T1), NO_RERUN, deps);
    expect(result.status).toBe('published');
    const version = '20261126T160000Z-full';
    expect(await keys(bucket, `bundles/${version}/`)).toEqual(
      [
        ...R1_FILES.map((name) => `bundles/${version}/${name}.ndjson.gz`),
        `bundles/${version}/ATTRIBUTION.md`,
        `bundles/${version}/manifest.json`,
      ].sort(),
    );
    const manifest = await manifestOf(bucket, version);
    expect(manifest.files.map((file) => file.name)).toEqual([
      'jurisdictions',
      'districts',
      'district_fallbacks',
      'offices',
      'office_powers',
      'elections',
      'filing_tracks',
      'results',
      'people',
      'person_aliases',
      'officeholders',
      'given_name_aliases',
      'power_phrases',
      'search_synonyms',
    ]);
    const phrases = await bundleRows(bucket, version, 'power_phrases', BPowerPhrasesSchema);
    expect(phrases).toHaveLength(41);
    for (const row of phrases) expect(row.source_key).toBe(row.power_id);
    const synonyms = await bundleRows(bucket, version, 'search_synonyms', BSearchSynonymSchema);
    expect(synonyms).toHaveLength(49);
    for (const row of synonyms) expect(row.source_key).toBe(row.term);
    expect(await bundleRows(bucket, version, 'results', BResultSchema)).toHaveLength(2);
    expect(manifest.checks.every((check) => check.passed)).toBe(true);
  });

  it('the manifest declares schema revision 1', async () => {
    const { bucket, deps } = await setupR1();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const manifest = await manifestOf(bucket, '20261126T160000Z-full');
    expect(manifest.schema_revision).toBe(1);
    expect((await manifestOf(bucket, '20261126T160000Z-geometry')).schema_revision).toBe(1);
  });

  it('a loader at revision 0 stops the run with loader_too_old and writes nothing under bundles/', async () => {
    const { bucket, deps } = await setupR1();
    await writeLoader(bucket, LOADER);
    expect(await runBundle(await context(bucket, T1), FULL, deps)).toEqual({
      status: 'stopped',
      reason: 'loader_too_old',
      failed: [],
    });
    await expectNothingPublished(bucket);
  });

  it('results of an office not in the bundle are left out and counted', async () => {
    const { bucket, deps } = await setupR1();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const version = '20261126T160000Z-full';
    const rows = await bundleRows(bucket, version, 'results', BResultSchema);
    expect(rows.map((row) => row.office_key)).not.toContain('zz-fixture-retired-office');
    const manifest = await manifestOf(bucket, version);
    expect(manifest.checks).toContainEqual({
      name: 'results_without_office',
      passed: true,
      detail: 'ZZ=1',
    });
    const coverage = CoverageStatsSchema.parse(
      await json(bucket, `reports/coverage/${version}.json`),
    );
    expect(coverage.states['ZZ']?.reported['results_without_office']).toBe(1);
  });

  it("election_key is the result's key when the bundle has that election and null otherwise", async () => {
    const { bucket, deps, stages } = await setupR1();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const rows = await bundleRows(bucket, '20261126T160000Z-full', 'results', BResultSchema);
    const byKey = new Map(rows.map((row) => [row.source_key, row]));
    expect(byKey.get(stages.election.source_key)?.election_key).toBe(stages.election.source_key);
    expect(byKey.get(stages.results[1]?.source_key ?? '')?.election_key).toBeNull();
    // The bundle's results never name an election the bundle lacks.
    const elections = new Set(
      (await bundleRows(bucket, '20261126T160000Z-full', 'elections', BElectionSchema)).map(
        (row) => row.source_key,
      ),
    );
    for (const row of rows) {
      if (row.election_key !== null) expect(elections.has(row.election_key)).toBe(true);
    }
  });

  it('cash and lean facts reach the officeholder and district rows', async () => {
    const { bucket, deps, stages } = await setupR1();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const version = '20261126T160000Z-full';
    const holder = (await bundleRows(bucket, version, 'officeholders', BOfficeholderSchema)).find(
      (row) => row.source_key === stages.holder.source_key,
    );
    expect(holder).toMatchObject({
      cash_on_hand_cents: 12_345_600,
      cash_as_of: '2026-09-30',
      cash_source_url: 'https://www.fec.gov/data/candidate/H0ZZ00001/',
    });
    const district = (await bundleRows(bucket, version, 'districts', BDistrictSchema)).find(
      (row) => row.source_key === stages.district,
    );
    expect(district?.lean).toBe(12.5);
    expect(district?.lean_basis).toBe('precinct_2020_county_swing');
    expect(district?.field_meta['lean']).toEqual({
      source_url: 'https://doi.org/10.7910/DVN/K7760H',
      quote: null,
      confidence: 'low',
      checked_at: '2026-11-20T00:00:00.000Z',
    });
    const manifest = await manifestOf(bucket, version);
    expect(Object.keys(manifest.datasets)).toEqual(
      expect.arrayContaining([
        'medsl-precinct-2024',
        'tiger-cd-past:2024',
        'fec-weball:2026',
        'vest',
      ]),
    );
  });

  it('the same outputs give byte-identical files', async () => {
    const { bucket, deps } = await setupR1();
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    expect((await runBundle(await context(bucket, T2), NO_RERUN, deps)).status).toBe('published');
    for (const name of R1_FILES) {
      const a = await bucket.getBytes(`bundles/20261126T160000Z-full/${name}.ndjson.gz`);
      const b = await bucket.getBytes(`bundles/20261126T160001Z-full/${name}.ndjson.gz`);
      expect(a, name).not.toBeNull();
      expect(Buffer.from(a ?? []).equals(Buffer.from(b ?? [])), name).toBe(true);
    }
  });

  it('ATTRIBUTION.md credits VEST and MEDSL when their datasets are in the manifest', async () => {
    const { bucket, deps } = await setupR1();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const text = Buffer.from(
      (await bucket.getBytes('bundles/20261126T160000Z-full/ATTRIBUTION.md')) ?? [],
    ).toString('utf8');
    const lines = text.split('\n');
    const vest = lines.filter((line) => line.includes('Voting and Election Science Team'));
    expect(vest).toHaveLength(1);
    expect(vest[0]).toContain('CC-BY-4.0');
    expect(lines.some((line) => line.includes('MIT Election Data and Science Lab'))).toBe(true);
    expect(lines.some((line) => line.includes('(2024)') && line.includes('Census'))).toBe(true);
    expect(lines.some((line) => line.includes('Federal Election Commission'))).toBe(true);
  });
});

// Revision 2: stage 12's forms and their PDFs (PIPE-bundle-writer, B-forms, B-assets).

const LOADER_R2 = { ...LOADER, schema_revision: 2 };
const R2 = '20261126T160000Z-full';

/** A blank form's bytes: a PDF header and a fixture line; only its hash and length matter here. */
function fixturePdf(n: number): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.7\n% fixture form ${String(n)}\n%%EOF\n`);
}

function formRow(
  state: string,
  sourceKey: string,
  pdf: Uint8Array,
  extra: Partial<BForm> = {},
): BForm {
  const sha256 = createHash('sha256').update(pdf).digest('hex');
  return BFormSchema.parse({
    source_key: sourceKey,
    state,
    office_type_id: null,
    jurisdiction_key: null,
    kind: 'declaration',
    ballot_line: null,
    title: 'Fixture Notice of Candidacy',
    source_url: `https://example.test/${state.toLowerCase()}/forms/notice.pdf`,
    asset: `../../assets/forms/${sha256}.pdf`,
    sha256,
    field_map: null,
    status: 'link_only',
    check_by_hand: false,
    checked_at: '2026-11-20T00:00:00.000Z',
    ...extra,
  });
}

async function writeForms(
  bucket: DataBucket,
  state: string,
  rows: readonly BForm[],
): Promise<void> {
  const result = await runStage(
    fixtureStage('s12-forms', state, { forms: rows }),
    await context(bucket, T1),
    [state],
    { dryRun: false },
  );
  expect(result.exitCode).toBe(0);
}

async function storePdf(bucket: DataBucket, pdf: Uint8Array): Promise<string> {
  const sha256 = createHash('sha256').update(pdf).digest('hex');
  await bucket.putBytes(bucketKeys.asset('forms', sha256, 'pdf'), pdf, 'application/pdf');
  return sha256;
}

/**
 * The ZZ outputs, a second fixture state ZY with a stage 1 output of its state jurisdiction only,
 * stage 12 outputs of both (two ZZ forms sharing one PDF, one ZY form), their PDFs in the home and
 * a revision 2 loader.
 */
async function setupR2(): Promise<{
  bucket: DataBucket;
  deps: BundleDeps;
  pdfs: { shared: string; second: string };
  forms: BForm[];
}> {
  const { bucket } = await getTestBucket('data');
  await writeZzStageOutputs(bucket);
  await writeLoader(bucket, LOADER_R2);
  const ctx = await context(bucket, T1);
  const zy = await runStage(
    fixtureStage(
      's01-base',
      'ZY',
      {
        jurisdictions: [
          jurisdiction('state:ZY', { kind: 'state', name: 'Fixture Second State', state: 'ZY' }),
        ],
        districts: [],
        district_fallbacks: [],
        geometry: [],
        coverage: [],
      },
      {
        datasets: {
          'census-gus': {
            edition: '2026',
            downloaded_on: '2026-11-26',
            source_url: 'https://example.test/gus.zip',
          },
        },
        checks: ['listing_header', 'unit_counts', 'join_rate', 'geometry_valid:ZY'].map((name) => ({
          name,
          passed: true,
          detail: 'passed',
        })),
      },
    ),
    ctx,
    ['ZY'],
    { dryRun: false },
  );
  expect(zy.exitCode).toBe(0);
  const sharedPdf = fixturePdf(1);
  const secondPdf = fixturePdf(2);
  const shared = await storePdf(bucket, sharedPdf);
  const second = await storePdf(bucket, secondPdf);
  const forms = [
    formRow('ZZ', 'ZZ|zz-notice|county-commission', sharedPdf, {
      office_type_id: 'county-commission',
      jurisdiction_key: 'state:ZZ',
    }),
    formRow('ZZ', 'ZZ|zz-notice|sheriff', sharedPdf, { office_type_id: 'sheriff' }),
    formRow('ZY', 'ZY|zy-declaration', secondPdf, {
      jurisdiction_key: 'state:ZY',
      kind: 'other',
      title: 'Fixture Declaration',
    }),
  ];
  await writeForms(
    bucket,
    'ZZ',
    forms.filter((row) => row.state === 'ZZ'),
  );
  await writeForms(
    bucket,
    'ZY',
    forms.filter((row) => row.state === 'ZY'),
  );
  return {
    bucket,
    deps: zzBundleDeps(await zzTemplatesDir(), { writerRevision: 2 }),
    pdfs: { shared, second },
    forms,
  };
}

describe('the bundle writer at revision 2', () => {
  it("the full bundle carries every state's forms", async () => {
    const { bucket, deps, forms } = await setupR2();
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R2);
    expect(manifest.states).toEqual(['ZY', 'ZZ']);
    expect(manifest.files.map((file) => file.name)).toEqual([...FULL_FILES]);
    const rows = await bundleRows(bucket, R2, 'forms', BFormSchema);
    const keys = forms
      .map((row) => row.source_key)
      .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    expect(rows.map((row) => row.source_key)).toEqual(keys);
    expect(new Set(rows.map((row) => row.state))).toEqual(new Set(['ZY', 'ZZ']));
    expect(manifest.files.find((file) => file.name === 'forms')?.rows).toBe(3);
    // Each row is written with its keys in the schema's order.
    const text = gunzipSync(
      (await bucket.getBytes(`bundles/${R2}/forms.ndjson.gz`)) ?? new Uint8Array(),
    ).toString('utf8');
    const first = JSON.parse(text.split('\n')[0] ?? '{}') as Record<string, unknown>;
    expect(Object.keys(first)).toEqual(Object.keys(BFormSchema.shape));
    expect(manifest.checks.every((check) => check.passed)).toBe(true);
  });

  it('form assets are listed with kind form', async () => {
    const { bucket, deps, pdfs } = await setupR2();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const manifest = await manifestOf(bucket, R2);
    const forms = manifest.assets.filter((asset) => asset.kind === 'form');
    expect(forms).toEqual(
      [pdfs.shared, pdfs.second].sort().map((sha256) => ({
        path: `../../assets/forms/${sha256}.pdf`,
        sha256,
        kind: 'form',
        bytes: fixturePdf(sha256 === pdfs.shared ? 1 : 2).byteLength,
        content_type: 'application/pdf',
      })),
    );
    // The photos are still listed, and the list is in path order.
    expect(manifest.assets.some((asset) => asset.kind === 'photo')).toBe(true);
    const paths = manifest.assets.map((asset) => asset.path);
    expect(paths).toEqual(
      [...paths].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))),
    );
  });

  it('the same outputs give byte-identical forms files', async () => {
    const { bucket, deps } = await setupR2();
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    expect((await runBundle(await context(bucket, T2), NO_RERUN, deps)).status).toBe('published');
    const a = await bucket.getBytes(`bundles/20261126T160000Z-full/forms.ndjson.gz`);
    const b = await bucket.getBytes(`bundles/20261126T160001Z-full/forms.ndjson.gz`);
    expect(a).not.toBeNull();
    expect(Buffer.from(a ?? []).equals(Buffer.from(b ?? []))).toBe(true);
    const assets = async (version: string) =>
      (await manifestOf(bucket, version)).assets.filter((asset) => asset.kind === 'form');
    expect(await assets('20261126T160001Z-full')).toEqual(await assets('20261126T160000Z-full'));
  });

  it('a missing form asset stops the run and publishes nothing', async () => {
    const { bucket, deps, pdfs } = await setupR2();
    await bucket.delete([bucketKeys.asset('forms', pdfs.second, 'pdf')]);
    const { lines, log } = captureLogger();
    const result = await runBundle({ ...(await context(bucket, T1)), log }, FULL, deps);
    expect(result).toEqual({
      status: 'stopped',
      reason: 'form_asset_missing',
      failed: [pdfs.second.slice(0, 12)],
    });
    await expectNothingPublished(bucket);
    const missing = lines.filter((line) => line.parsed['event'] === 'form_asset_missing');
    expect(missing).toHaveLength(1);
    // Only the hash prefix reaches the log.
    expect(lines.some((line) => line.raw.includes(pdfs.second))).toBe(false);
  });

  it('a form whose jurisdiction is not in the bundle fails integrity', async () => {
    const { bucket, deps } = await setupR2();
    await rewriteStageOutput(await context(bucket, T1), 's12-forms', 'ZY', {
      forms: (rows) => rows.map((row) => ({ ...row, jurisdiction_key: 'census:999999' })),
    });
    const { lines, log } = captureLogger();
    expect(await runBundle({ ...(await context(bucket, T1)), log }, FULL, deps)).toMatchObject({
      status: 'stopped',
      reason: 'checks_failed',
      failed: ['referential_integrity'],
    });
    await expectNothingPublished(bucket);
    const stopped = lines.find((line) => line.parsed['event'] === 'bundle.stopped');
    expect(stopped?.raw).not.toContain('census:999999');
  });

  it('a form whose office type is not in data/office-types.yaml fails integrity', async () => {
    const { bucket, deps } = await setupR2();
    await rewriteStageOutput(await context(bucket, T1), 's12-forms', 'ZZ', {
      forms: (rows) => rows.map((row) => ({ ...row, office_type_id: 'fixture-no-such-type' })),
    });
    expect(await runBundle(await context(bucket, T1), FULL, deps)).toMatchObject({
      status: 'stopped',
      reason: 'checks_failed',
      failed: ['referential_integrity'],
    });
    await expectNothingPublished(bucket);
  });

  it('the manifest says revision 2', async () => {
    const { bucket, deps } = await setupR2();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    expect((await manifestOf(bucket, R2)).schema_revision).toBe(2);
    expect(BUNDLE_SCHEMA_REVISION).toBe(38);
  });

  it('a loader at revision 1 refuses with loader_too_old', async () => {
    const { bucket, deps } = await setupR2();
    await writeLoader(bucket, LOADER_R1);
    expect(await runBundle(await context(bucket, T1), FULL, deps)).toEqual({
      status: 'stopped',
      reason: 'loader_too_old',
      failed: [],
    });
    await expectNothingPublished(bucket);
  });

  it('a writer below revision 2 writes no forms file and lists no form asset', async () => {
    const { bucket } = await setupR2();
    const deps = zzBundleDeps(await zzTemplatesDir(), { writerRevision: 1 });
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R2);
    expect(manifest.files.map((file) => file.name)).toEqual(
      FULL_FILES.filter((name) => name !== 'forms'),
    );
    expect(manifest.assets.some((asset) => asset.kind === 'form')).toBe(false);
    expect(await bucket.getBytes(`bundles/${R2}/forms.ndjson.gz`)).toBeNull();
  });
});

// Revision 3: stage 8's filings (PIPE-bundle-writer, B-filings, B-filings-bundle).

const LOADER_R3 = { ...LOADER, schema_revision: 3 };
const R3 = '20261126T160000Z-full';
const SHERIFF = 'zz-fixture-county-sheriff';
const PRECINCT = 'zz-fixture-county-democratic-party-precinct-committee-member';
const FILED_1 = '2026-11-26T15:10:00.000Z';
const FILED_2 = '2026-11-26T15:20:00.000Z';
const ZZ_ADAPTERS = [
  { id: 'zz-alpha', state: 'ZZ' },
  { id: 'zz-beta', state: 'ZZ' },
] as const;

/** A list fact of the kind North Carolina's list gives (seats, term, partisan; D-325). */
function listFact(key: string, field: 'term_years' | 'partisan', value: number | boolean): Fact {
  return datasetFact({
    table: 'offices',
    key,
    field,
    value,
    sourceUrl: 'https://example.test/zz/candidate-list',
    quote: `Fixture contest; ${field}=${String(value)}`,
    checkedAt: FILED_1,
  });
}

/** A ZZ list adapter whose one fetch gives `names`, each placed on the sheriff's office, with `facts`; or a refused fetch. */
function listAdapter(
  id: string,
  names: readonly string[] | 'challenge',
  facts: readonly Fact[] = [],
): FilingAdapter {
  return fakeAdapter({
    id,
    state: 'ZZ',
    class: 'single_file',
    conditional: true,
    bodies: names === 'challenge' ? [] : [Buffer.from(names.join('\n'))],
    rows: (raw) => ({
      rows: Buffer.from(raw)
        .toString('utf8')
        .split('\n')
        .map((name, i) =>
          fixtureParsedFiling({ name }, { officeHint: SHERIFF, facts: i === 0 ? facts : [] }),
        ),
      errors: 0,
      partyLabels: [],
      statusLabels: [],
    }),
    ...(names === 'challenge'
      ? { fetch: () => Promise.reject(new FilingFetchError('challenge')) }
      : {}),
  });
}

/** One by-hand filings run of the adapters at `at`, below revision 3 so it publishes nothing. */
async function runList(bucket: DataBucket, at: string, adapters: readonly FilingAdapter[]) {
  return runFilings(filingsRunContext({ bucket, now: at }), {
    sources: adapters.map((adapter) => adapter.id),
    states: null,
    fromArchive: false,
    dryRun: false,
    adapters,
    writerRevision: 2,
  });
}

/** The ZZ outputs with two list sources, a revision 3 loader and revision 3 deps. */
async function setupR3(): Promise<{ bucket: DataBucket; deps: BundleDeps }> {
  const { bucket } = await getTestBucket('data');
  await writeZzStageOutputs(bucket);
  await writeLoader(bucket, LOADER_R3);
  const result = await runList(bucket, FILED_1, [
    listAdapter(
      'zz-alpha',
      ['Fixture Alpha One', 'Fixture Alpha Two'],
      [listFact(SHERIFF, 'partisan', true), listFact(PRECINCT, 'term_years', 2)],
    ),
    listAdapter('zz-beta', ['Fixture Beta One']),
  ]);
  expect(result.outcomes.map((outcome) => outcome.outcome)).toEqual(['full', 'full']);
  return {
    bucket,
    deps: zzBundleDeps(await zzTemplatesDir(), {
      writerRevision: 3,
      filingAdapters: ZZ_ADAPTERS,
    }),
  };
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Rewrites a source's rows file with `rows`, and its record and `_meta.json` to match, as a run would. */
async function replaceSourceRows(
  bucket: DataBucket,
  source: string,
  rows: readonly BFiling[],
): Promise<void> {
  const body = encodeNdjsonGz(sortFilings(rows));
  await bucket.putBytes(sourceFileKey('ZZ', source, 'rows'), body, 'application/gzip');
  const record = await readSourceSnapshot(bucket, 'ZZ', source);
  const snapshot = Buffer.from(
    JSON.stringify({ ...record, rows: rows.length, rows_sha256: rowsSha256(rows) }),
  );
  await bucket.putBytes(sourceFileKey('ZZ', source, 'snapshot'), snapshot, 'application/json');
  const meta = await readStageMeta(bucket, 's08-filings', 'ZZ');
  if (meta === null) expect.fail('no _meta.json');
  const hashes = new Map([
    [metaFileName(source, 'rows'), sha256(body)],
    [metaFileName(source, 'snapshot'), sha256(snapshot)],
  ]);
  await bucket.putJson(
    bucketKeys.stageMeta('s08-filings', 'ZZ'),
    {
      ...meta,
      files: meta.files.map((file) => ({ ...file, sha256: hashes.get(file.name) ?? file.sha256 })),
    },
    StageMetaSchema,
  );
}

describe('the bundle writer at revision 3', () => {
  it('below revision 3 the full bundle has no filings file and no filing_sources entry, and published.json is unchanged', async () => {
    const { bucket } = await setupR3();
    const deps = zzBundleDeps(await zzTemplatesDir(), {
      writerRevision: 2,
      filingAdapters: ZZ_ADAPTERS,
    });
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R3);
    expect(manifest.schema_revision).toBe(2);
    expect(manifest.files.map((file) => file.name)).toEqual([...FULL_FILES]);
    expect(manifest.filing_sources).toEqual([]);
    expect(await bucket.getBytes(`bundles/${R3}/filings.ndjson.gz`)).toBeNull();
    expect(await bucket.getBytes(bucketKeys.filingsPublished())).toBeNull();
    const coverage = CoverageStatsSchema.parse(await json(bucket, `reports/coverage/${R3}.json`));
    expect(coverage.states['ZZ']?.filing_adapter).toEqual({
      id: null,
      status: 'none',
      reason: 'no_adapter',
    });
    // The list's facts wait for revision 3: the office keeps its template's value and level.
    const sheriff = (await bundleRows(bucket, R3, 'offices', BOfficeSchema)).find(
      (row) => row.slug === SHERIFF,
    );
    expect(sheriff?.field_meta['partisan']?.confidence).toBe('medium');
  });

  it("the full bundle carries each source's latest full snapshot", async () => {
    const { bucket, deps } = await setupR3();
    await runList(bucket, FILED_2, [listAdapter('zz-alpha', ['Fixture Alpha Three'])]);
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R3);
    expect(manifest.schema_revision).toBe(3);
    expect(manifest.files.map((file) => file.name)).toEqual([...FULL_FILES, 'filings']);
    const rows = await bundleRows(bucket, R3, 'filings', BFilingSchema);
    expect(rows.map((row) => [row.source, row.raw.name])).toEqual([
      ['zz-alpha', 'Fixture Alpha Three'],
      ['zz-beta', 'Fixture Beta One'],
    ]);
    expect(rows.every((row) => row.office_hint === SHERIFF)).toBe(true);
    expect(manifest.files.find((file) => file.name === 'filings')?.rows).toBe(2);
    const coverage = CoverageStatsSchema.parse(await json(bucket, bucketKeys.coverage(R3)));
    const state = coverage.states['ZZ'];
    expect(state?.filing_adapters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'zz-alpha', list: 'adapter', last_full_at: FILED_2 }),
        expect.objectContaining({ id: 'zz-beta', list: 'adapter' }),
      ]),
    );
    expect(state?.records).toEqual([]);
    expect(state?.reported['conflicts_measured']).toBe(1);
  });

  it('a source read again unchanged has the time of that read, and nothing else moves', async () => {
    const { bucket, deps } = await setupR3();
    const again = await runList(bucket, FILED_2, [
      listAdapter('zz-alpha', ['Fixture Alpha One', 'Fixture Alpha Two']),
    ]);
    expect(again.outcomes[0]).toMatchObject({ outcome: 'not_modified' });
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R3);
    expect(manifest.filing_sources).toEqual([
      { source: 'zz-alpha', state: 'ZZ', snapshot: 'full', fetched_at: FILED_2, rows: 2 },
      { source: 'zz-beta', state: 'ZZ', snapshot: 'full', fetched_at: FILED_1, rows: 1 },
    ]);
    expect(
      manifest.checks.filter((check) => check.name.startsWith('filings_read:')).map((c) => c.name),
    ).toEqual(['filings_read:zz-alpha:ZZ', 'filings_read:zz-beta:ZZ']);
    const coverage = CoverageStatsSchema.parse(await json(bucket, bucketKeys.coverage(R3)));
    expect(coverage.states['ZZ']?.filing_adapters).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'zz-alpha', last_full_at: FILED_1 })]),
    );
  });

  it('a source whose newest run failed is carried with its last full rows', async () => {
    const { bucket, deps } = await setupR3();
    const failed = await runList(bucket, FILED_2, [listAdapter('zz-alpha', 'challenge')]);
    expect(failed.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'challenge' });
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const rows = await bundleRows(bucket, R3, 'filings', BFilingSchema);
    expect(rows.filter((row) => row.source === 'zz-alpha').map((row) => row.raw.name)).toEqual([
      'Fixture Alpha One',
      'Fixture Alpha Two',
    ]);
    const entry = (await manifestOf(bucket, R3)).filing_sources.find(
      (source) => source.source === 'zz-alpha',
    );
    expect(entry).toEqual({
      source: 'zz-alpha',
      state: 'ZZ',
      snapshot: 'full',
      fetched_at: FILED_1,
      rows: 2,
    });
  });

  it('the same stage outputs give byte-identical files', async () => {
    const { bucket, deps } = await setupR3();
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    expect((await runBundle(await context(bucket, T2), NO_RERUN, deps)).status).toBe('published');
    for (const name of [...FULL_FILES, 'filings']) {
      const a = await bucket.getBytes(`bundles/20261126T160000Z-full/${name}.ndjson.gz`);
      const b = await bucket.getBytes(`bundles/20261126T160001Z-full/${name}.ndjson.gz`);
      expect(a, name).not.toBeNull();
      expect(Buffer.from(a ?? []).equals(Buffer.from(b ?? [])), name).toBe(true);
    }
    const sources = async (version: string) => (await manifestOf(bucket, version)).filing_sources;
    expect(await sources('20261126T160001Z-full')).toEqual(await sources('20261126T160000Z-full'));
  });

  it('a filings row with an address is left out, and nothing is inferred from its absence', async () => {
    const { bucket, deps } = await setupR3();
    const read = await readSourceRows(bucket, 'ZZ', 'zz-alpha');
    const [row, other] = read?.rows ?? [];
    if (row === undefined || other === undefined) expect.fail('no filing rows');
    await replaceSourceRows(bucket, 'zz-alpha', [
      { ...row, raw: { ...row.raw, jurisdiction_text: 'Fixture 123 Main Street' } },
      other,
    ]);
    const { lines, log } = captureLogger();
    const result = await runBundle({ ...(await context(bucket, T1)), log }, NO_RERUN, deps);
    expect(result.status).toBe('published');
    const rows = await bundleRows(bucket, R3, 'filings', BFilingSchema);
    expect(rows.map((filing) => filing.source_key)).not.toContain(row.source_key);
    expect(rows.map((filing) => filing.source_key)).toContain(other.source_key);
    expect(JSON.stringify(rows)).not.toContain('Main Street');
    expect(lines.some((line) => line.raw.includes('Main Street'))).toBe(false);
    const manifest = await manifestOf(bucket, R3);
    expect(
      manifest.filing_sources.map(({ source, snapshot, rows: count }) => [source, snapshot, count]),
    ).toEqual([
      ['zz-alpha', 'none', 1],
      ['zz-beta', 'full', 1],
    ]);
    expect(manifest.checks).toContainEqual({
      name: 'rows_cut',
      passed: true,
      detail: 'filings row with personal data: 1',
    });
    // The list counts as published, so the filings run does not publish the same one every hour.
    expect((await readPublished(bucket))['zz-alpha']).toMatchObject({ rows: 2 });
  });

  it('filing_sources lists each carried source', async () => {
    const { bucket, deps } = await setupR3();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    expect((await manifestOf(bucket, R3)).filing_sources).toEqual([
      { source: 'zz-alpha', state: 'ZZ', snapshot: 'full', fetched_at: FILED_1, rows: 2 },
      { source: 'zz-beta', state: 'ZZ', snapshot: 'full', fetched_at: FILED_1, rows: 1 },
    ]);
  });

  it('a state with no s08 output adds no filings row and no filing_sources entry', async () => {
    const { bucket } = await getTestBucket('data');
    await writeZzStageOutputs(bucket);
    await writeLoader(bucket, LOADER_R3);
    const deps = zzBundleDeps(await zzTemplatesDir(), { writerRevision: 3, filingAdapters: [] });
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R3);
    expect(manifest.files.find((file) => file.name === 'filings')?.rows).toBe(0);
    expect(await bundleRows(bucket, R3, 'filings', BFilingSchema)).toEqual([]);
    expect(manifest.filing_sources).toEqual([]);
    expect(await bucket.getBytes(bucketKeys.filingsPublished())).toBeNull();
    const coverage = CoverageStatsSchema.parse(await json(bucket, `reports/coverage/${R3}.json`));
    expect(coverage.states['ZZ']?.filing_adapter).toEqual({
      id: null,
      status: 'none',
      reason: null,
    });
  });

  it('NC facts reach offices through confidence', async () => {
    const { bucket, deps } = await setupR3();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const offices = await bundleRows(bucket, R3, 'offices', BOfficeSchema);
    // Agreeing with the grounded template value, the list makes it high.
    const sheriff = offices.find((row) => row.slug === SHERIFF);
    expect(sheriff?.partisan).toBe(true);
    expect(sheriff?.field_meta['partisan']?.confidence).toBe('high');
    // Where the template had no value, the list's value is the office's, quoted from the list.
    const precinct = offices.find((row) => row.slug === PRECINCT);
    expect(precinct?.term_years).toBe(2);
    expect(precinct?.field_meta['term_years']?.source_url).toBe(
      'https://example.test/zz/candidate-list',
    );
  });

  it("published.json records the full bundle's version", async () => {
    const { bucket, deps } = await setupR3();
    const puts: string[] = [];
    const recording: DataBucket = {
      ...bucket,
      putJson: (key, value, schema) => {
        puts.push(key);
        return bucket.putJson(key, value, schema);
      },
    };
    await runBundle({ ...(await context(bucket, T1)), bucket: recording }, NO_RERUN, deps);
    expect(puts.indexOf(bucketKeys.filingsPublished())).toBeGreaterThan(
      puts.indexOf('bundles/index/full.json'),
    );
    const published = await readPublished(bucket);
    const alpha = await readSourceSnapshot(bucket, 'ZZ', 'zz-alpha');
    expect(Object.keys(published)).toEqual(['zz-alpha', 'zz-beta']);
    expect(published['zz-alpha']).toMatchObject({
      state: 'ZZ',
      rows: 2,
      rows_sha256: alpha?.rows_sha256,
      version: R3,
    });
    expect(published['zz-beta']?.version).toBe(R3);
    // An hourly run that finds the same rows then publishes nothing.
    const again = await runList(bucket, FILED_2, [
      listAdapter(
        'zz-alpha',
        ['Fixture Alpha One', 'Fixture Alpha Two'],
        [listFact(SHERIFF, 'partisan', true), listFact(PRECINCT, 'term_years', 2)],
      ),
    ]);
    expect(again.changedSources).toEqual([]);
  });

  it('coverage names the adapter and its failure reason', async () => {
    const { bucket, deps } = await setupR3();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const first = CoverageStatsSchema.parse(await json(bucket, `reports/coverage/${R3}.json`));
    expect(first.states['ZZ']?.filing_adapter).toEqual({
      id: 'zz-alpha',
      status: 'adapter',
      reason: null,
    });
    await runList(bucket, FILED_2, [listAdapter('zz-alpha', 'challenge')]);
    await runBundle(await context(bucket, T2), NO_RERUN, deps);
    const second = CoverageStatsSchema.parse(
      await json(bucket, 'reports/coverage/20261126T160001Z-full.json'),
    );
    expect(second.states['ZZ']?.filing_adapter).toEqual({
      id: 'zz-alpha',
      status: 'adapter',
      reason: 'challenge',
    });
  });

  it('with a loader at revision 2 the writer refuses with loader_too_old', async () => {
    const { bucket, deps } = await setupR3();
    await writeLoader(bucket, LOADER_R2);
    expect(await runBundle(await context(bucket, T1), FULL, deps)).toEqual({
      status: 'stopped',
      reason: 'loader_too_old',
      failed: [],
    });
    await expectNothingPublished(bucket);
    expect(await bucket.getBytes(bucketKeys.filingsPublished())).toBeNull();
  });
});

// Revision 5: the field_report_resolutions file (B-field_report_resolutions), empty until the
// correction loop's evidence fills it.

const LOADER_R5 = { ...LOADER, schema_revision: 5 };
const R5 = '20261126T160000Z-full';
const R5_SECOND = '20261126T160001Z-full';
const R5_THIRD = '20261126T160002Z-full';
const REPORT_KEPT = '00000000-0000-4000-8000-000000000001';
const REPORT_URL = 'https://www.fixturecounty.example/board';

/** A supported field report of the correction loop with one `offices.seats` evidence entry. */
function supportedReport(id: string, slug: string, seats: number): FieldReportRecord {
  return {
    report_id: id,
    office_slug: slug,
    state: 'ZZ',
    field: 'seats',
    export_key: 'field-reports/2026-11-25/fixture-export-1.ndjson.gz',
    reported_at: '2026-11-25T12:00:00.000Z',
    status: 'supported',
    reason: null,
    host: 'www.fixturecounty.example',
    url: REPORT_URL,
    final_url: REPORT_URL,
    attempts: 0,
    texts: ['b'.repeat(64)],
    refs: [{ ref: 'o1', kind: 'office', key: slug, label: 'Fixture office' }],
    fields: ['seats'],
    evidence: [
      {
        table: 'offices',
        key: slug,
        ref_key: slug,
        unit_sha256: 'b'.repeat(64),
        column: 'seats',
        kind: 'field_report',
        value: seats,
        source_url: REPORT_URL,
        quote: `The board has ${String(seats)} members.`,
        checked_at: '2026-11-25T12:00:00.000Z',
      },
    ],
    updated_at: '2026-11-25T12:00:00.000Z',
    supported_at: '2026-11-25T12:00:00.000Z',
  };
}

async function writeReportState(
  bucket: DataBucket,
  reports: readonly FieldReportRecord[],
): Promise<void> {
  await bucket.putJson(
    FIELD_REPORT_STATE_KEY,
    {
      version: 1,
      exports_read: [],
      reports: Object.fromEntries(reports.map((r) => [r.report_id, r])),
      texts: {},
    },
    FieldReportStateSchema,
  );
}

async function setupR5(): Promise<{ bucket: DataBucket; deps: BundleDeps }> {
  const { bucket } = await getTestBucket('data');
  await writeZzStageOutputs(bucket);
  await writeLoader(bucket, LOADER_R5);
  return { bucket, deps: zzBundleDeps(await zzTemplatesDir(), { writerRevision: 5 }) };
}

describe('the bundle writer at revision 5', () => {
  it('writes the resolutions file at revision 5', async () => {
    const { bucket, deps } = await setupR5();
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R5);
    expect(manifest.schema_revision).toBe(5);
    expect(manifest.files.map((file) => file.name)).toEqual([
      ...FULL_FILES,
      'filings',
      'field_report_resolutions',
    ]);
    const entry = manifest.files.find((file) => file.name === 'field_report_resolutions');
    expect(entry).toMatchObject({
      state: null,
      path: 'field_report_resolutions.ndjson.gz',
      rows: 0,
    });
    const bytes = await bucket.getBytes(`bundles/${R5}/field_report_resolutions.ndjson.gz`);
    expect(bytes).not.toBeNull();
    expect(bytes?.byteLength).toBe(entry?.bytes);
    expect(
      createHash('sha256')
        .update(bytes ?? new Uint8Array())
        .digest('hex'),
    ).toBe(entry?.sha256);
    expect(
      await bundleRows(bucket, R5, 'field_report_resolutions', BFieldReportResolutionSchema),
    ).toEqual([]);
    expect(manifest.checks.every((check) => check.passed)).toBe(true);
  });

  it('same inputs, same bytes', async () => {
    const { bucket, deps } = await setupR5();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    await runBundle(await context(bucket, T2), NO_RERUN, deps);
    const a = await bucket.getBytes(`bundles/${R5}/field_report_resolutions.ndjson.gz`);
    const b = await bucket.getBytes(`bundles/${R5_SECOND}/field_report_resolutions.ndjson.gz`);
    expect(a).not.toBeNull();
    expect(Buffer.from(a ?? []).equals(Buffer.from(b ?? []))).toBe(true);
  });

  it('a writer below revision 5 writes no resolutions file', async () => {
    const { bucket } = await setupR5();
    const deps = zzBundleDeps(await zzTemplatesDir(), { writerRevision: 4 });
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R5);
    expect(manifest.files.some((file) => file.name === 'field_report_resolutions')).toBe(false);
    expect(await bucket.getBytes(`bundles/${R5}/field_report_resolutions.ndjson.gz`)).toBeNull();
  });

  it('a loader at revision 4 refuses with loader_too_old', async () => {
    const { bucket, deps } = await setupR5();
    await writeLoader(bucket, { ...LOADER, schema_revision: 4 });
    expect(await runBundle(await context(bucket, T1), FULL, deps)).toEqual({
      status: 'stopped',
      reason: 'loader_too_old',
      failed: [],
    });
    await expectNothingPublished(bucket);
  });

  it('carries a supported report', async () => {
    const { bucket, deps } = await setupR5();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const office = (await bundleRows(bucket, R5, 'offices', BOfficeSchema))[0];
    expect(office).toBeDefined();
    const slug = office?.slug ?? '';
    // A supported report whose value the merge keeps.
    await writeReportState(bucket, [supportedReport(REPORT_KEPT, slug, office?.seats ?? 1)]);
    expect((await runBundle(await context(bucket, T2), NO_RERUN, deps)).status).toBe('published');
    const rows = await bundleRows(
      bucket,
      R5_SECOND,
      'field_report_resolutions',
      BFieldReportResolutionSchema,
    );
    expect(rows).toEqual([
      { source_key: REPORT_KEPT, report_id: REPORT_KEPT, office_key: slug, field: 'seats' },
    ]);
    const manifest = await manifestOf(bucket, R5_SECOND);
    expect(manifest.files.find((file) => file.name === 'field_report_resolutions')?.rows).toBe(1);
  });

  it('same inputs, same bytes with a state file present', async () => {
    const { bucket, deps } = await setupR5();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const office = (await bundleRows(bucket, R5, 'offices', BOfficeSchema))[0];
    await writeReportState(bucket, [
      supportedReport(REPORT_KEPT, office?.slug ?? '', office?.seats ?? 1),
    ]);
    await runBundle(await context(bucket, T2), NO_RERUN, deps);
    await runBundle(await context(bucket, T3), NO_RERUN, deps);
    const a = await bucket.getBytes(`bundles/${R5_SECOND}/field_report_resolutions.ndjson.gz`);
    const b = await bucket.getBytes(`bundles/${R5_THIRD}/field_report_resolutions.ndjson.gz`);
    expect(a).not.toBeNull();
    expect(Buffer.from(a ?? []).equals(Buffer.from(b ?? []))).toBe(true);
    expect(
      await bundleRows(bucket, R5_THIRD, 'field_report_resolutions', BFieldReportResolutionSchema),
    ).toHaveLength(1);
  });
});

const LOADER_R9 = { ...LOADER, schema_revision: 9 };
const R9 = '20261126T160000Z-full';
const CHIEF = 'president-of-the-united-states';
const DEPUTY = 'vice-president-of-the-united-states';

/** Stage 7's result of the fixture President's 2024 contest in Alabama, an election stage 2 does not write. */
const RESULT_2024: BElectorContest = {
  source_key: `${CHIEF}|2024-11-05|AL`,
  office_key: CHIEF,
  election_key: null,
  election_date: '2024-11-05',
  state: 'AL',
  unit: 'state',
  allocation: 'statewide',
  electoral_votes: 9,
  total_votes: 1000,
  winner_votes: 600,
  margin_votes: 250,
  candidates: [
    { name: 'Fixture Candidate One', party: null, votes: 600, electoral_votes: 9, winner: true },
    { name: 'Fixture Candidate Two', party: null, votes: 350, electoral_votes: 0, winner: false },
  ],
  certified: true,
  ballot_tracks: null,
  source_url: 'https://example.test/fixture/electoral-results',
  checked_at: '2026-11-20T00:00:00.000Z',
  field_meta: {},
};

async function setupR9(writerRevision = 9): Promise<{ bucket: DataBucket; deps: BundleDeps }> {
  const { bucket } = await getTestBucket('data');
  await writeZzStageOutputs(bucket);
  await writeZzNationOutputs(bucket, { electorResults: [RESULT_2024] });
  await writeLoader(bucket, LOADER_R9);
  return { bucket, deps: zzBundleDeps(await zzTemplatesDir(), { writerRevision }) };
}

describe('the bundle writer with the nation', () => {
  it('writes the elector contests file and its manifest count', async () => {
    const { bucket, deps } = await setupR9();
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R9);
    expect(manifest.schema_revision).toBe(9);
    expect(manifest.files.map((file) => file.name)).toEqual([
      ...FULL_FILES,
      'filings',
      'field_report_resolutions',
      'parties',
      'elector_contests',
    ]);
    const entry = manifest.files.find((file) => file.name === 'elector_contests');
    // 56 units for each office at the 2028 general, and stage 7's 2024 contest.
    expect(entry).toMatchObject({ state: null, path: 'elector_contests.ndjson.gz', rows: 113 });
    const bytes = await bucket.getBytes(`bundles/${R9}/elector_contests.ndjson.gz`);
    expect(bytes?.byteLength).toBe(entry?.bytes);
    expect(
      createHash('sha256')
        .update(bytes ?? new Uint8Array())
        .digest('hex'),
    ).toBe(entry?.sha256);
    const contests = await bundleRows(bucket, R9, 'elector_contests', BElectorContestSchema);
    expect(contests).toHaveLength(113);
    expect(contests.find((c) => c.source_key === RESULT_2024.source_key)).toEqual(RESULT_2024);
    const elections = await bundleRows(bucket, R9, 'elections', BElectionSchema);
    const electionKeys = new Set(elections.map((e) => e.source_key));
    for (const contest of contests.filter((c) => c.election_date === '2028-11-07')) {
      expect(electionKeys.has(contest.election_key ?? '')).toBe(true);
    }
    expect(contests.filter((c) => c.office_key === DEPUTY)).toHaveLength(56);

    const offices = await bundleRows(bucket, R9, 'offices', BOfficeSchema);
    expect(offices.filter((o) => o.jurisdiction_key === 'nation:US').map((o) => o.slug)).toEqual([
      CHIEF,
      DEPUTY,
    ]);
    const jurisdictions = await bundleRows(bucket, R9, 'jurisdictions', BJurisdictionSchema);
    expect(jurisdictions.filter((j) => j.kind === 'nation').map((j) => j.source_key)).toEqual([
      'nation:US',
    ]);
    const holders = await bundleRows(bucket, R9, 'officeholders', BOfficeholderSchema);
    expect(
      holders
        .filter((h) => h.office_key === CHIEF || h.office_key === DEPUTY)
        .map((h) => h.term_end),
    ).toEqual(['2029-01-20', '2029-01-20']);
    expect(manifest.checks.every((check) => check.passed)).toBe(true);
    expect(manifest.checks.map((check) => check.name)).toContain('geometry_valid:US');

    // The nation's geometry is a file of its own in the geometry bundle.
    const geometry = await manifestOf(bucket, '20261126T160000Z-geometry');
    expect(geometry.states).toContain('US');
    expect(geometry.files.some((file) => file.name === 'geometry' && file.state === 'US')).toBe(
      true,
    );
    const coverage = CoverageStatsSchema.parse(
      await json(bucket, 'reports/coverage/20261126T160000Z-full.json'),
    );
    expect(coverage.states['US']?.reported).toMatchObject({
      nation_offices: 2,
      elector_contests: 113,
      elector_results: 1,
      elector_conflicts: 0,
    });
  });

  it('a writer below revision 9 writes no elector contests file', async () => {
    const { bucket, deps } = await setupR9(8);
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R9);
    expect(manifest.files.some((file) => file.name === 'elector_contests')).toBe(false);
    expect(await bucket.getBytes(`bundles/${R9}/elector_contests.ndjson.gz`)).toBeNull();
  });
});

// Revision 8: the people's party proof and the parties file (B-people, B-parties; D-944).

const LOADER_R8 = { ...LOADER, schema_revision: 8 };
const R8 = '20261126T160000Z-full';
const R8_SECOND = '20261126T160001Z-full';
const SECOND_PARTY_SOURCE = 'https://example.test/zz/second-party-source';
const PARTY_PROOF = {
  source_url: 'https://example.test/zz/party-roster',
  quote: 'Fixture roster: party column.',
  confidence: 'high',
  checked_at: '2026-11-20T00:00:00.000Z',
  second_source_url: SECOND_PARTY_SOURCE,
};

/** A ZZ list whose candidates state one registered minor party and one unregistered minor party. */
function partyListAdapter(): FilingAdapter {
  return fakeAdapter({
    id: 'zz-alpha',
    state: 'ZZ',
    class: 'single_file',
    conditional: true,
    bodies: [Buffer.from('Fixture Party Candidate')],
    rows: () => ({
      rows: [
        fixtureParsedFiling(
          { name: 'Fixture Party Candidate', party: 'working_families' },
          { officeHint: SHERIFF },
        ),
        fixtureParsedFiling(
          { name: 'Fixture Civic Candidate', party: 'fixture_civic' },
          { officeHint: SHERIFF },
        ),
      ],
      errors: 0,
      partyLabels: ['Working Families Party', 'Fixture Civic Party'],
      statusLabels: [],
    }),
  });
}

/** Adds the party proof to every person with a party, in stage 2's and stage 9's rows. */
function withPartyProof(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) =>
    row['party'] === null ? row : { ...row, field_meta: { party: PARTY_PROOF } },
  );
}

/** The ZZ outputs with party proofs, one labelled minor party in stage 9's labels, a party list and a revision 8 loader. */
async function setupR8(): Promise<{ bucket: DataBucket; deps: BundleDeps }> {
  const { bucket } = await getTestBucket('data');
  await writeZzStageOutputs(bucket);
  await writeLoader(bucket, LOADER_R8);
  const ctx = await context(bucket, '2026-11-26T15:05:00.000Z');
  await rewriteStageOutput(ctx, 's02-known', 'ZZ', { people: withPartyProof });
  await rewriteStageOutput(ctx, 's09-people', 'ZZ', {
    people: withPartyProof,
    party_labels: () => [
      { key: 'democratic', label: 'Democrat', source_url: SECOND_PARTY_SOURCE, rank: 2 },
    ],
  });
  const result = await runList(bucket, FILED_1, [partyListAdapter()]);
  expect(result.outcomes.map((outcome) => outcome.outcome)).toEqual(['full']);
  return {
    bucket,
    deps: zzBundleDeps(await zzTemplatesDir(), {
      writerRevision: 8,
      filingAdapters: [{ id: 'zz-alpha', state: 'ZZ' }],
    }),
  };
}

describe('the bundle writer at revision 8', () => {
  it('a full bundle holds parties.ndjson.gz and its manifest counts it', async () => {
    const { bucket, deps } = await setupR8();
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R8);
    expect(manifest.schema_revision).toBe(8);
    expect(manifest.files.map((file) => file.name)).toEqual([
      ...FULL_FILES,
      'filings',
      'field_report_resolutions',
      'parties',
    ]);
    const entry = manifest.files.find((file) => file.name === 'parties');
    const bytes = await bucket.getBytes(`bundles/${R8}/parties.ndjson.gz`);
    expect(bytes?.byteLength).toBe(entry?.bytes);
    expect(sha256(bytes ?? new Uint8Array())).toBe(entry?.sha256);

    const parties = await bundleRows(bucket, R8, 'parties', BPartySchema);
    expect(parties).toHaveLength(entry?.rows ?? -1);
    // Every key the bundle's people and filings name has a row, and independent is never a party.
    const people = await bundleRows(bucket, R8, 'people', BPersonSchema);
    const named = new Set(
      people.flatMap((person) => (person.party === null ? [] : [person.party])),
    );
    named.add('working_families');
    named.add('fixture_civic');
    named.delete('independent');
    expect(parties.map((row) => row.key)).toEqual([...named].sort());
    // A register name beats the label stage 9 or a filing list read; an unregistered party keeps the list's printed label.
    const register = await loadParties();
    const democratic = register.names['democratic'];
    const workingFamilies = register.names['working_families'];
    expect(parties.find((row) => row.key === 'democratic')).toEqual({
      source_key: 'democratic',
      key: 'democratic',
      name: democratic?.name,
      source_url: democratic?.source_url,
      checked_at: `${democratic?.retrieved_on ?? ''}T00:00:00.000Z`,
    });
    expect(parties.find((row) => row.key === 'working_families')).toEqual({
      source_key: 'working_families',
      key: 'working_families',
      name: workingFamilies?.name,
      source_url: workingFamilies?.source_url,
      checked_at: `${workingFamilies?.retrieved_on ?? ''}T00:00:00.000Z`,
    });
    expect(parties.find((row) => row.key === 'fixture_civic')).toEqual({
      source_key: 'fixture_civic',
      key: 'fixture_civic',
      name: 'Fixture Civic Party',
      source_url: FIXTURE_LIST_URL,
      checked_at: FILED_1,
    });

    // Each person with a party carries its proof, both sources kept.
    const withParty = people.filter((person) => person.party !== null);
    expect(withParty.length).toBeGreaterThan(0);
    for (const person of withParty) {
      expect(person.field_meta.party?.second_source_url).toBe(SECOND_PARTY_SOURCE);
    }

    const coverage = CoverageStatsSchema.parse(await json(bucket, `reports/coverage/${R8}.json`));
    const reported = coverage.states['ZZ']?.reported ?? {};
    expect(reported['party_name_missing']).toBe(0);
    for (const name of PARTY_COUNTERS) expect(reported[name]).toBeGreaterThanOrEqual(0);
    expect(reported['party_two_sources']).toBeGreaterThan(0);
    expect(manifest.checks.every((check) => check.passed)).toBe(true);
  });

  it('the same outputs give byte-identical parties files', async () => {
    const { bucket, deps } = await setupR8();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    await runBundle(await context(bucket, T2), NO_RERUN, deps);
    const a = await bucket.getBytes(`bundles/${R8}/parties.ndjson.gz`);
    const b = await bucket.getBytes(`bundles/${R8_SECOND}/parties.ndjson.gz`);
    expect(a).not.toBeNull();
    expect(Buffer.from(a ?? []).equals(Buffer.from(b ?? []))).toBe(true);
  });

  it('a writer below revision 8 writes no parties file', async () => {
    const { bucket } = await setupR8();
    const deps = zzBundleDeps(await zzTemplatesDir(), { writerRevision: 7 });
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R8);
    expect(manifest.files.some((file) => file.name === 'parties')).toBe(false);
    expect(await bucket.getBytes(`bundles/${R8}/parties.ndjson.gz`)).toBeNull();
  });

  it('a loader at revision 7 refuses with loader_too_old', async () => {
    const { bucket, deps } = await setupR8();
    await writeLoader(bucket, { ...LOADER, schema_revision: 7 });
    expect(await runBundle(await context(bucket, T1), FULL, deps)).toEqual({
      status: 'stopped',
      reason: 'loader_too_old',
      failed: [],
    });
    await expectNothingPublished(bucket);
  });
});

// Revision 11: the districts' registered voters (B-district_registrations, D-942 O-G).

const R11 = '20261126T160000Z-full';
const SENATE_1 = 'tiger:sldu:99001';

function registrationRow(district: string, asOf: string, basis: 'eavs' | 'state_statistics') {
  return {
    source_key: `${district}|${asOf}|${basis}`,
    district_key: district,
    as_of: asOf,
    registered: 1000,
    active: 900,
    basis,
    source_url: 'https://example.test/zz/registration',
    quote: `Fixture District: 1000 registered as of ${asOf}`,
    checked_at: '2026-11-20T00:00:00.000Z',
  };
}

/** The ZZ outputs, a registration output of two rows (or `rows`) and a revision 11 loader. */
async function setupR11(
  rows = [
    registrationRow(SENATE_1, '2024-11-05', 'eavs'),
    registrationRow(SENATE_1, '2024-11-02', 'state_statistics'),
  ],
): Promise<{ bucket: DataBucket; deps: BundleDeps }> {
  const { bucket } = await getTestBucket('data');
  await writeZzStageOutputs(bucket);
  await writeLoader(bucket, { ...LOADER, schema_revision: 11 });
  const module = fixtureStage(
    's07-registration',
    'ZZ',
    { district_registrations: rows, coverage: [{ name: 'registration_conflict', value: 0 }] },
    { checks: [{ name: 'registration:ZZ', passed: true, detail: 'eavs_rows=1' }] },
  );
  const result = await runStage(module, await context(bucket, '2026-11-26T15:05:00.000Z'), ['ZZ'], {
    dryRun: false,
  });
  expect(result.exitCode).toBe(0);
  return { bucket, deps: zzBundleDeps(await zzTemplatesDir(), { writerRevision: 11 }) };
}

describe('the bundle writer at revision 11', () => {
  it('carries district_registrations.ndjson.gz, listed in its manifest, and the coverage blocks', async () => {
    const { bucket, deps } = await setupR11();
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R11);
    expect(manifest.schema_revision).toBe(11);
    expect(manifest.files.map((file) => file.name).slice(-2)).toEqual([
      'elector_contests',
      'district_registrations',
    ]);
    const entry = manifest.files.find((file) => file.name === 'district_registrations');
    expect(entry).toMatchObject({ state: null, path: 'district_registrations.ndjson.gz', rows: 2 });
    const bytes = await bucket.getBytes(`bundles/${R11}/district_registrations.ndjson.gz`);
    expect(bytes?.byteLength).toBe(entry?.bytes);
    expect(
      createHash('sha256')
        .update(bytes ?? new Uint8Array())
        .digest('hex'),
    ).toBe(entry?.sha256);
    const rows = await bundleRows(
      bucket,
      R11,
      'district_registrations',
      BDistrictRegistrationSchema,
    );
    expect(rows.map((row) => row.source_key)).toEqual([
      `${SENATE_1}|2024-11-02|state_statistics`,
      `${SENATE_1}|2024-11-05|eavs`,
    ]);
    expect(manifest.checks.find((check) => check.name === 'referential_integrity')?.passed).toBe(
      true,
    );
    const coverage = CoverageStatsSchema.parse(await json(bucket, `reports/coverage/${R11}.json`));
    expect(coverage.states['ZZ']?.registration).toEqual({
      districts: 1,
      eavs: 1,
      state_statistics: 1,
      conflicts: 0,
    });
    expect(coverage.states['ZZ']?.budgets).toMatchObject({ with_budget: 0 });
  });

  it('a registration row whose district is not in the bundle stops it', async () => {
    const { bucket, deps } = await setupR11([
      registrationRow('tiger:sldu:99009', '2024-11-05', 'eavs'),
    ]);
    const result = await runBundle(await context(bucket, T1), NO_RERUN, deps);
    expect(result).toMatchObject({ status: 'stopped', reason: 'checks_failed' });
    await expectNothingPublished(bucket);
  });

  it('a writer below revision 11 writes no registrations file and checks none', async () => {
    const { bucket } = await setupR11([registrationRow('tiger:sldu:99009', '2024-11-05', 'eavs')]);
    const deps = zzBundleDeps(await zzTemplatesDir(), { writerRevision: 10 });
    expect((await runBundle(await context(bucket, T1), NO_RERUN, deps)).status).toBe('published');
    const manifest = await manifestOf(bucket, R11);
    expect(manifest.files.some((file) => file.name === 'district_registrations')).toBe(false);
    expect(await bucket.getBytes(`bundles/${R11}/district_registrations.ndjson.gz`)).toBeNull();
  });
});

describe('pay history in full bundles', () => {
  it.each([23, 24])(
    'keeps register periods and proof from revision 24 (writer %i)',
    async (revision) => {
      const { bucket, deps } = await setup();
      await writeLoader(bucket, { ...LOADER, schema_revision: revision });
      const register = {
        register: 'zz-register',
        year: 2024,
        jurisdiction_key: 'census:990001',
        office_type_id: 'sheriff',
        title_contains: null,
        position: 'Sheriff',
        rows_reported: 1,
        pay: { kind: 'salary', amount_cents: 700_000, period: 'month' },
        benefits: null,
        source_url: 'https://example.test/zz/register/2024.csv',
        quote: 'Sheriff, 2024: rate $7,000 per month',
        checked_at: '2026-11-15T00:00:00.000Z',
      };
      const stage = fixtureStage('s03-pay', 'ZZ', { register_pay: [register], statute_pay: [] });
      const ctx = await context(bucket, '2026-11-26T15:05:00.000Z');
      expect((await runStage(stage, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
      expect(
        await runBundle(await context(bucket, T1), FULL, { ...deps, writerRevision: revision }),
      ).toMatchObject({ status: 'published' });
      const file = (await manifestOf(bucket, R11)).files.find(
        (item) => item.name === 'office_pay_years',
      );
      if (revision < 24) {
        expect(file).toBeUndefined();
        return;
      }
      expect(file).toMatchObject({ state: null, path: 'office_pay_years.ndjson.gz', rows: 1 });
      expect(await bundleRows(bucket, R11, 'office_pay_years', BOfficePayYearSchema)).toEqual([
        {
          source_key: `${SHERIFF}|2024|month`,
          office_key: SHERIFF,
          year: register.year,
          period: register.pay.period,
          amount_cents: register.pay.amount_cents,
          basis: 'register',
          source_url: register.source_url,
          quote: register.quote,
          checked_at: register.checked_at,
        },
      ]);
    },
  );

  it('omits the replacement file if a state expanded without a register', async () => {
    const { bucket, deps } = await setup();
    await writeLoader(bucket, { ...LOADER, schema_revision: 24 });
    expect(
      (await runBundle(await context(bucket, T1), NO_RERUN, { ...deps, writerRevision: 24 }))
        .status,
    ).toBe('published');
    expect(
      (await manifestOf(bucket, R11)).files.some((item) => item.name === 'office_pay_years'),
    ).toBe(false);
  });
});

describe("the bundle writer's promotion artifact", () => {
  const V1 = '20261126T160000Z-full';
  const V2 = '20261126T160001Z-full';
  const G1 = '20261126T160000Z-geometry';
  const dirs: string[] = [];

  afterAll(async () => {
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function artifactFolder(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'bundle-artifact-'));
    dirs.push(dir);
    return dir;
  }

  async function readArtifact(dir: string): Promise<PromoteArtifact> {
    return PromoteArtifactSchema.parse(
      JSON.parse(await readFile(join(dir, PROMOTE_FILE), 'utf8')) as unknown,
    );
  }

  /** Every listed file has the bucket's bytes and the SHA-256 and length promote.json gives. */
  async function expectFiles(bucket: DataBucket, dir: string): Promise<string[]> {
    const artifact = await readArtifact(dir);
    for (const file of artifact.files) {
      const bytes = await readFile(join(dir, file.key));
      expect(bytes.equals(Buffer.from((await bucket.getBytes(file.key)) ?? [])), file.key).toBe(
        true,
      );
      expect(file.bytes).toBe(bytes.length);
      expect(file.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
    return artifact.files.map((file) => file.key);
  }

  function assetKeys(manifest: BundleManifest): string[] {
    return manifest.assets.map((asset) => asset.path.slice('../../'.length));
  }

  it('the first artifact is complete', async () => {
    const { bucket, deps } = await setup();
    const dir = await artifactFolder();
    const { log, lines } = captureLogger();
    const ctx = await context(bucket, T1);
    await runBundle({ ...ctx, log }, { ...NO_RERUN, artifactDir: dir }, deps);
    const held = await expectFiles(bucket, dir);
    expect(await readArtifact(dir)).toMatchObject({ kind: 'full', version: V1, complete: true });
    expect(held.sort()).toEqual(
      [
        ...(await keys(bucket, `bundles/${V1}/`)),
        ...(await keys(bucket, `bundles/${G1}/`)),
        ...assetKeys(await manifestOf(bucket, V1)),
      ].sort(),
    );
    expect(lines.find((line) => line.parsed.event === 'bundle.artifact')?.parsed).toMatchObject({
      version: V1,
      complete: true,
      files: held.length,
    });
  });

  it('writes an incremental artifact', async () => {
    const { bucket, deps, pdfs } = await setupR2();
    // The first bundle has the forms of one state only, so the second lists one asset more.
    await writeForms(bucket, 'ZY', []);
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const second = formRow('ZY', 'ZY|zy-declaration', fixturePdf(2), {
      jurisdiction_key: 'state:ZY',
    });
    await writeForms(bucket, 'ZY', [second]);
    const dir = await artifactFolder();
    await runBundle(await context(bucket, T2), { ...NO_RERUN, artifactDir: dir }, deps);
    const held = await expectFiles(bucket, dir);
    expect((await readArtifact(dir)).complete).toBe(false);
    expect(held.sort()).toEqual(
      [...(await keys(bucket, `bundles/${V2}/`)), `assets/forms/${pdfs.second}.pdf`].sort(),
    );
  });

  it('an incremental artifact carries a changed geometry', async () => {
    const { bucket, deps } = await setup();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const ctx = await context(bucket, T2);
    await rewriteStageOutput(ctx, 's01-base', 'ZZ', {
      geometry: (rows) =>
        rows.map((row, i) => (i === 0 ? { ...row, label_point: [-79.25, 35.25] } : row)),
    });
    const dir = await artifactFolder();
    await runBundle(ctx, { ...NO_RERUN, artifactDir: dir }, deps);
    const held = await expectFiles(bucket, dir);
    expect((await readArtifact(dir)).complete).toBe(false);
    expect(held.sort()).toEqual(
      [
        ...(await keys(bucket, `bundles/${V2}/`)),
        ...(await keys(bucket, 'bundles/20261126T160001Z-geometry/')),
        // The unchanged file the new geometry manifest names in the earlier folder.
        `bundles/${G1}/zip_centroids.ndjson.gz`,
      ].sort(),
    );
  });

  it('--artifact-all includes everything', async () => {
    const { bucket, deps } = await setup();
    await runBundle(await context(bucket, T1), NO_RERUN, deps);
    const changed = await context(bucket, T2);
    await rewriteStageOutput(changed, 's01-base', 'ZZ', {
      geometry: (rows) =>
        rows.map((row, i) => (i === 0 ? { ...row, label_point: [-79.25, 35.25] } : row)),
    });
    await runBundle(changed, NO_RERUN, deps);
    const dir = await artifactFolder();
    await runBundle(
      await context(bucket, T3),
      { ...NO_RERUN, artifactDir: dir, artifactAll: true },
      deps,
    );
    const version = '20261126T160002Z-full';
    const held = await expectFiles(bucket, dir);
    expect((await readArtifact(dir)).complete).toBe(true);
    expect(held.sort()).toEqual(
      [
        ...(await keys(bucket, `bundles/${version}/`)),
        ...(await keys(bucket, 'bundles/20261126T160001Z-geometry/')),
        `bundles/${G1}/zip_centroids.ndjson.gz`,
        ...assetKeys(await manifestOf(bucket, version)),
      ].sort(),
    );
  });

  it('no artifact without the option, and none on a dry run, a geometry run or a stop', async () => {
    const { bucket, deps } = await setup();
    const dir = await artifactFolder();
    await runBundle(await context(bucket, T1), { ...FULL, dryRun: true, artifactDir: dir }, deps);
    await runBundle(
      await context(bucket, T1),
      { kind: 'geometry', dryRun: false, states: 'all', artifactDir: dir },
      deps,
    );
    const { log, lines } = captureLogger();
    const plain = await context(bucket, T2);
    await runBundle({ ...plain, log }, { ...NO_RERUN, artifactDir: null }, deps);
    expect(lines.map((line) => line.parsed.event)).not.toContain('bundle.artifact');
    await bucket.delete([bucketKeys.loaderInfo()]);
    expect(
      await runBundle(await context(bucket, T3), { ...NO_RERUN, artifactDir: dir }, deps),
    ).toMatchObject({ status: 'stopped', reason: 'loader_missing' });
    expect(await readdir(dir)).toEqual([]);
  });

  it('a failure to write the artifact fails the run after the bundle is published', async () => {
    const { bucket, deps } = await setup();
    const dir = await artifactFolder();
    // A file where the artifact's folder should be.
    const blocked = join(dir, 'blocked');
    await writeFile(blocked, '');
    await expect(
      runBundle(await context(bucket, T1), { ...NO_RERUN, artifactDir: blocked }, deps),
    ).rejects.toThrow();
    expect(BundlePointerSchema.parse(await json(bucket, 'bundles/index/full.json'))).toMatchObject({
      version: V1,
    });
  });
});
