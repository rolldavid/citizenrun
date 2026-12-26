import { rm } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import {
  BContactPointSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BundleManifestSchema,
  COUNTY_SITE_REVISION,
  FILE_FIRST_REVISION,
} from '@citizenrun/shared';
import type { BContactPoint, BJurisdiction } from '@citizenrun/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { CONTACT_POINTS_FILE, CONTACT_POINTS_STAGE } from '../contacts/filter.ts';
import { buildContactPoint } from '../contacts/schema.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { runStage } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { LISTING_DATASET, PARSED_LISTING_FILE, readParsedListing } from '../sources/census-gus.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema, writeDatasetRows } from '../sources/dataset.ts';
import { DOTGOV_DATASET, DOTGOV_FILE, DOTGOV_HEADER, DOTGOV_URL } from '../sources/dotgov.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  fixtureStage,
  writeZzStageOutputs,
  zzBundleDeps,
  zzContext,
  zzTemplatesDir,
} from './testing/zz-outputs.ts';
import { runBundle } from './writer.ts';

const PROCESS_START = '2026-11-26T18:44:02.000Z';
const EXPECTED_VERSION = '20261126T184402Z-full';
const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function setupRevisionBucket(revision: number) {
  const bucket = createMemoryBucket();
  await writeZzStageOutputs(bucket);
  await bucket.putBytes(
    bucketKeys.loaderInfo(),
    Buffer.from(
      JSON.stringify({
        schema_version: 1,
        schema_revision: revision,
        updated_at: '2026-11-26T14:00:00.000Z',
      }),
    ),
    'application/json',
  );
  const templatesDir = await zzTemplatesDir();
  tempDirs.push(templatesDir);
  const setupCtx = await zzContext(bucket, new Date(PROCESS_START), 'zz-contacts-setup');
  const jurisdictions =
    (await loadStageRows(setupCtx, 's01-base', 'ZZ', 'jurisdictions', BJurisdictionSchema)) ?? [];
  const offices =
    (await loadStageRows(setupCtx, 's04-expand', 'ZZ', 'offices', BOfficeSchema)) ?? [];
  return { bucket, templatesDir, setupCtx, jurisdictions, offices };
}

async function readContactPoints(
  bucket: DataBucket,
  version: string,
): Promise<readonly BContactPoint[] | null> {
  const bytes = await bucket.getBytes(bucketKeys.bundleFile(version, 'contact_points.ndjson.gz'));
  if (bytes === null) return null;
  return gunzipSync(bytes)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => BContactPointSchema.parse(JSON.parse(line)));
}

async function readUnits(bucket: DataBucket): Promise<readonly BJurisdiction[]> {
  const key = bucketKeys.bundleFile(EXPECTED_VERSION, 'jurisdictions.ndjson.gz');
  return gunzipSync((await bucket.getBytes(key)) ?? new Uint8Array())
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => BJurisdictionSchema.parse(JSON.parse(line)));
}

describe('contact_points in full bundles (schema revision 35 gating)', () => {
  it('omits contact_points.ndjson.gz cleanly when no stage output exists at revision 35', async () => {
    const { bucket, templatesDir } = await setupRevisionBucket(FILE_FIRST_REVISION.contact_points);
    const ctx = await zzContext(bucket, new Date(PROCESS_START), 'zz-contacts-empty');
    const deps = zzBundleDeps(templatesDir, {
      writerRevision: FILE_FIRST_REVISION.contact_points,
    });

    const outcome = await runBundle(ctx, { kind: 'full', dryRun: false, states: [] }, deps);
    expect(outcome).toMatchObject({ status: 'published', fullVersion: EXPECTED_VERSION });

    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(EXPECTED_VERSION, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest?.files.some((file) => file.name === 'contact_points')).toBe(false);
    expect(await readContactPoints(bucket, EXPECTED_VERSION)).toBeNull();
  }, 60_000);

  it('omits contact_points below revision 35 even when s06-contacts output exists', async () => {
    const rev34 = FILE_FIRST_REVISION.contact_points - 1;
    const { bucket, templatesDir, setupCtx, jurisdictions } = await setupRevisionBucket(rev34);
    const unit = jurisdictions.find((j) => j.kind === 'county' || j.kind === 'city');
    expect(unit).toBeDefined();
    if (unit === undefined) return;

    const validPoint = buildContactPoint({
      owner_kind: 'unit',
      owner_key: unit.source_key,
      kind: 'phone',
      value: '(336) 555-2368',
      label: 'Main office',
      source_id: 'census-gus',
      source_url: 'https://www.census.gov/governments',
      quote: 'Main Office (336) 555-2368',
      checked_at: '2026-11-20',
      confirmation: 'single_source',
      agreeing_sources: ['census-gus'],
    });
    const stage = fixtureStage(CONTACT_POINTS_STAGE, 'ZZ', {
      [CONTACT_POINTS_FILE]: [validPoint],
    });
    expect((await runStage(stage, setupCtx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const ctx = await zzContext(bucket, new Date(PROCESS_START), 'zz-contacts-rev34');
    const deps = zzBundleDeps(templatesDir, { writerRevision: rev34 });
    const outcome = await runBundle(ctx, { kind: 'full', dryRun: false, states: [] }, deps);
    expect(outcome).toMatchObject({ status: 'published', fullVersion: EXPECTED_VERSION });

    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(EXPECTED_VERSION, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest?.files.some((file) => file.name === 'contact_points')).toBe(false);
    expect(await readContactPoints(bucket, EXPECTED_VERSION)).toBeNull();
  }, 60_000);

  it('filters candidates through contactPointSet at rev 35, writes surviving rows, and logs reason counts only', async () => {
    const rev35 = FILE_FIRST_REVISION.contact_points;
    const { bucket, templatesDir, setupCtx, jurisdictions } = await setupRevisionBucket(rev35);
    const unit = jurisdictions.find((j) => j.kind === 'county' || j.kind === 'city');
    expect(unit).toBeDefined();
    if (unit === undefined) return;

    const goodPhone = buildContactPoint({
      owner_kind: 'unit',
      owner_key: unit.source_key,
      kind: 'phone',
      value: '(336) 555-2368',
      label: 'Main office',
      source_id: 'census-gus',
      source_url: 'https://www.census.gov/governments',
      quote: 'Main Office (336) 555-2368',
      checked_at: '2026-11-20',
      confirmation: 'single_source',
      agreeing_sources: ['census-gus'],
    });
    const badPrivatePhone = buildContactPoint({
      owner_kind: 'unit',
      owner_key: unit.source_key,
      kind: 'phone',
      value: '(336) 555-2999',
      label: 'Main office',
      source_id: 'census-gus',
      source_url: 'https://www.census.gov/governments',
      quote: 'Home336-555-2999',
      checked_at: '2026-11-20',
      confirmation: 'single_source',
      agreeing_sources: ['census-gus'],
    });
    const badWithheld = buildContactPoint({
      owner_kind: 'unit',
      owner_key: unit.source_key,
      kind: 'phone',
      value: '(336) 555-2888',
      label: 'District Attorney',
      source_id: 'census-gus',
      source_url: 'https://www.census.gov/governments',
      quote: 'District Attorney (336) 555-2888',
      checked_at: '2026-11-20',
      confirmation: 'single_source',
      agreeing_sources: ['census-gus'],
    });
    const badVendorLink = buildContactPoint({
      owner_kind: 'unit',
      owner_key: unit.source_key,
      kind: 'meeting_link',
      value: 'https://fixture.legistar.com/Calendar.aspx',
      label: 'meetings and agendas',
      source_id: 'census-gus',
      source_url: 'https://www.census.gov/governments',
      quote: 'Meetings',
      checked_at: '2026-11-20',
      confirmation: 'single_source',
      agreeing_sources: ['census-gus'],
    });

    const stage = fixtureStage(CONTACT_POINTS_STAGE, 'ZZ', {
      [CONTACT_POINTS_FILE]: [goodPhone, badPrivatePhone, badWithheld, badVendorLink],
    });
    expect((await runStage(stage, setupCtx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const { log, lines } = captureLogger();
    const baseCtx = await zzContext(bucket, new Date(PROCESS_START), 'zz-contacts-rev35');
    const deps = zzBundleDeps(templatesDir, { writerRevision: rev35 });
    const outcome = await runBundle(
      { ...baseCtx, log },
      { kind: 'full', dryRun: false, states: [] },
      deps,
    );
    expect(outcome).toMatchObject({ status: 'published', fullVersion: EXPECTED_VERSION });

    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(EXPECTED_VERSION, 'manifest.json'),
      BundleManifestSchema,
    );
    const entry = manifest?.files.find((file) => file.name === 'contact_points');
    expect(entry).toMatchObject({
      name: 'contact_points',
      state: null,
      path: 'contact_points.ndjson.gz',
      rows: 1,
    });

    const written = await readContactPoints(bucket, EXPECTED_VERSION);
    expect(written).toEqual([goodPhone]);

    const filterLog = lines.find(
      (line) => line.parsed.event === 'bundle.contact_points_filtered',
    )?.parsed;
    expect(filterLog).toMatchObject({
      candidates: 4,
      kept: 1,
      refused: 3,
      refusedByReason: {
        home_line: 1,
        link_not_official: 1,
        office_withheld: 1,
      },
    });
    // Zero values, labels, or quotes in the filter log line.
    const serializedLog = JSON.stringify(filterLog);
    expect(serializedLog).not.toMatch(/555|legistar|District Attorney|Main office/i);
  }, 60_000);

  it('omits contact_points.ndjson.gz completely when all candidate rows are refused (never writes an empty file)', async () => {
    const rev35 = FILE_FIRST_REVISION.contact_points;
    const { bucket, templatesDir, setupCtx, jurisdictions } = await setupRevisionBucket(rev35);
    const unit = jurisdictions.find((j) => j.kind === 'county' || j.kind === 'city');
    expect(unit).toBeDefined();
    if (unit === undefined) return;

    const refusedOnly = buildContactPoint({
      owner_kind: 'unit',
      owner_key: unit.source_key,
      kind: 'phone',
      value: '(336) 555-2999',
      label: 'Main office',
      source_id: 'census-gus',
      source_url: 'https://www.census.gov/governments',
      quote: 'Home336-555-2999',
      checked_at: '2026-11-20',
      confirmation: 'single_source',
      agreeing_sources: ['census-gus'],
    });
    const stage = fixtureStage(CONTACT_POINTS_STAGE, 'ZZ', {
      [CONTACT_POINTS_FILE]: [refusedOnly],
    });
    expect((await runStage(stage, setupCtx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const ctx = await zzContext(bucket, new Date(PROCESS_START), 'zz-contacts-all-refused');
    const deps = zzBundleDeps(templatesDir, { writerRevision: rev35 });
    const outcome = await runBundle(ctx, { kind: 'full', dryRun: false, states: [] }, deps);
    expect(outcome).toMatchObject({ status: 'published', fullVersion: EXPECTED_VERSION });

    const manifest = await bucket.getJson(
      bucketKeys.bundleFile(EXPECTED_VERSION, 'manifest.json'),
      BundleManifestSchema,
    );
    expect(manifest?.files.some((file) => file.name === 'contact_points')).toBe(false);
    expect(await readContactPoints(bucket, EXPECTED_VERSION)).toBeNull();
  }, 60_000);

  /** Two counties with a FIPS code each and a registered .gov name each, as stage 1 stores them. */
  async function writeCountyRegister(bucket: DataBucket, setupCtx: RunContext): Promise<void> {
    const listing = [];
    for await (const row of readParsedListing(setupCtx, '2026')) {
      listing.push(row.pid6 === '990007' ? { ...row, fips_county: '003' } : row);
    }
    await writeDatasetRows(
      setupCtx,
      { dataset: LISTING_DATASET, edition: '2026', file: PARSED_LISTING_FILE },
      listing,
    );
    const edition = '2026-05-01';
    const lines = [
      DOTGOV_HEADER.join(','),
      'wrencounty.gov,County,Fixture County,,Fixture,ZZ,',
      'ferncounty.gov,County,Fixture Second County,,Fixture,ZZ,',
    ];
    const body = await bucket.putBytes(
      bucketKeys.dataset(DOTGOV_DATASET, edition, DOTGOV_FILE),
      Buffer.from(`${lines.join('\n')}\n`),
      'text/csv',
    );
    await bucket.putJson(
      bucketKeys.dataset(DOTGOV_DATASET, edition, EDITION_RECORD_FILE),
      {
        dataset: DOTGOV_DATASET,
        edition,
        downloaded_on: edition,
        source_url: DOTGOV_URL,
        seeded: false,
        files: [
          {
            name: DOTGOV_FILE,
            url: DOTGOV_URL,
            sha256: body.sha256,
            bytes: body.bytes,
            etag: null,
            last_modified: null,
          },
        ],
      },
      EditionRecordSchema,
    );
  }

  it("writes the .gov name registered to each unit's county and takes a contact it proves, from revision 38", async () => {
    const { bucket, templatesDir, setupCtx, jurisdictions } =
      await setupRevisionBucket(COUNTY_SITE_REVISION);
    const city = jurisdictions.find((unit) => unit.source_key === 'census:990002');
    expect(city).toMatchObject({ kind: 'city', website: null });
    await writeCountyRegister(bucket, setupCtx);
    const at = (host: string, value: string) =>
      buildContactPoint({
        owner_kind: 'unit',
        owner_key: 'census:990002',
        kind: 'phone',
        value,
        label: 'Main office',
        source_id: 'zz-county-page',
        source_url: `https://www.${host}/cities`,
        quote: `Main Office ${value}`,
        checked_at: '2026-11-20',
        confirmation: 'single_source',
        agreeing_sources: ['zz-county-page'],
      });
    const own = at('wrencounty.gov', '(336) 555-2371');
    const stage = fixtureStage(CONTACT_POINTS_STAGE, 'ZZ', {
      [CONTACT_POINTS_FILE]: [own, at('ferncounty.gov', '(336) 555-2372')],
    });
    expect((await runStage(stage, setupCtx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    const ctx = await zzContext(bucket, new Date(PROCESS_START), 'zz-contacts-county');
    const outcome = await runBundle(
      ctx,
      { kind: 'full', dryRun: false, states: [] },
      zzBundleDeps(templatesDir, { writerRevision: COUNTY_SITE_REVISION }),
    );
    expect(outcome).toMatchObject({ status: 'published', fullVersion: EXPECTED_VERSION });
    expect(await readContactPoints(bucket, EXPECTED_VERSION)).toEqual([own]);
    const sites = new Map(
      (await readUnits(bucket)).map((unit) => [unit.source_key, unit.county_gov_site]),
    );
    expect(sites.get('census:990002')).toBe('https://wrencounty.gov/');
    expect(sites.get('census:990007')).toBe('https://ferncounty.gov/');
    expect(sites.get('state:ZZ')).toBeNull();
    // The county a unit belongs to is not filled in from this.
    const written = (await readUnits(bucket)).find((unit) => unit.source_key === 'census:990002');
    expect(written?.parent_key).toBe(city?.parent_key);
  }, 60_000);

  it('leaves the field out below revision 38, where the loader refuses it', async () => {
    const before = COUNTY_SITE_REVISION - 1;
    const { bucket, templatesDir, setupCtx } = await setupRevisionBucket(before);
    await writeCountyRegister(bucket, setupCtx);
    const ctx = await zzContext(bucket, new Date(PROCESS_START), 'zz-contacts-before-county');
    const outcome = await runBundle(
      ctx,
      { kind: 'full', dryRun: false, states: [] },
      zzBundleDeps(templatesDir, { writerRevision: before }),
    );
    expect(outcome).toMatchObject({ status: 'published' });
    expect((await readUnits(bucket)).some((unit) => 'county_gov_site' in unit)).toBe(false);
  }, 60_000);
});
