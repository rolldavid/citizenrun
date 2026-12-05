import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import {
  BundleManifestSchema,
  FILE_FIRST_REVISION,
  LOADER_SCHEMA_REVISION,
  civicId,
  newId,
} from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixtureEnqueue,
  fixtureVersion,
  getTestDb,
  insertFieldReport,
  insertUser,
  putTestObject,
  resetStorage,
  testDataBucketClient,
  testMediaStore,
  writeFixtureBundle,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureBundleInput, FixtureRows } from '../testing/index.ts';
import { createMediaAssetWriter } from './assets.ts';
import { insertLoadingBundle, loadBundle } from './load.ts';
import type { LoadResult } from './load.ts';
import { bucketReader } from './reader.ts';
import { revertBundle } from './revert.ts';

// TEST-bundle-loader, milestone 11 rows: PIPE-loader-field-reports. Fixture offices of state ZZ,
// reports from the harness factories.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T06:00:00Z');
const LATER = new Date('2027-01-16T06:00:00Z');
const LAST = new Date('2027-01-17T06:00:00Z');
const O = 'zz-fixture-seat-001';
const P = 'zz-fixture-seat-002';
const FILES: FixtureRows = zzBundle({ today: TODAY, offices: 2, electionsPerOffice: 1 });
/** The revision just below the resolutions file, or the loader's own while the loader is below it (it then stages the file early). */
const BEFORE_RESOLUTIONS =
  Math.min(FILE_FIRST_REVISION.field_report_resolutions, LOADER_SCHEMA_REVISION + 1) - 1;

type Resolution = {
  source_key: string;
  report_id: string;
  office_key: string;
  field: string | null;
};
type Report = { id: string; status: string; decided_at: string | null; decided_by: string | null };

function version(minute: number, kind: 'full' | 'filings' = 'full'): string {
  return fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full').replace(
    /-full$/,
    `-${kind}`,
  );
}

function input(minute: number, manifest?: Partial<BundleManifest>): FixtureBundleInput {
  return {
    version: version(minute),
    files: structuredClone(FILES),
    geometry: zzGeometry(),
    ...(manifest === undefined ? {} : { manifest }),
  };
}

function resolution(reportId: string, officeKey: string, field: string | null = null): Resolution {
  return { source_key: reportId, report_id: reportId, office_key: officeKey, field };
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Writes the bundle, adds a field_report_resolutions file of `rows` to its manifest when given, and loads it. */
async function load(
  bundle: FixtureBundleInput,
  rows: readonly Resolution[] | null,
  now: Date,
): Promise<{ bundleId: string; result: LoadResult }> {
  const db = getTestDb();
  const { manifestKey, manifest } = await writeFixtureBundle(bundle);
  if (rows !== null) {
    const gz = gzipSync(Buffer.from(rows.map((row) => `${JSON.stringify(row)}\n`).join('')));
    const path = 'field_report_resolutions.ndjson.gz';
    await putTestObject('data', `bundles/${bundle.version}/${path}`, gz, 'application/gzip');
    const next = BundleManifestSchema.parse({
      ...manifest,
      files: [
        ...manifest.files,
        {
          name: 'field_report_resolutions',
          state: null,
          path,
          sha256: sha256(gz),
          bytes: gz.length,
          rows: rows.length,
        },
      ],
    });
    await putTestObject('data', manifestKey, Buffer.from(JSON.stringify(next)), 'application/json');
  }
  const bundleId = await db.transaction((tx) =>
    insertLoadingBundle(tx, { version: bundle.version, kind: 'full' }),
  );
  if (bundleId === null) throw new Error('A bundle of this version already exists.');
  const result = await loadBundle(
    db,
    bucketReader(testDataBucketClient(), manifestKey),
    'manifest.json',
    {
      bundleId,
      approved: false,
      now,
      enqueue: await fixtureEnqueue(),
      media: createMediaAssetWriter(testMediaStore()),
    },
  );
  return { bundleId, result };
}

async function report(id: string): Promise<Report> {
  const [row] = await getTestDb().execute<Report>(
    sql`select id, status, decided_at::text as decided_at, decided_by from field_reports where id = ${id}::uuid`,
    'objects',
  );
  if (row === undefined) throw new Error('No such report.');
  return row;
}

async function reportChanges(
  bundleId: string,
): Promise<{ row_key: unknown; op: string; before: unknown; text: string }[]> {
  return getTestDb().execute(
    sql`select row_key, op, before, to_jsonb(c)::text as text from bundle_changes c
        where bundle_id = ${bundleId}::uuid and table_name = 'field_reports' order by id`,
    'objects',
  );
}

/** Loads the two ZZ offices, then opens a report on `office`. */
async function openReport(office: string = O) {
  const first = await load(input(0), null, NOW);
  expect(first.result.status).toBe('loaded');
  return insertFieldReport(getTestDb(), { officeId: civicId('offices', office) });
}

function iso(at: Date): string {
  return at.toISOString();
}

beforeEach(async () => {
  await resetStorage();
});

describe('the field-reports step', () => {
  it('listed open reports are fixed', async () => {
    const r1 = await openReport();
    const { bundleId, result } = await load(
      input(1),
      [resolution(r1.id, O, 'filing_fee_cents')],
      LATER,
    );
    expect(result.status).toBe('loaded');
    const fixed = await report(r1.id);
    expect(fixed.status).toBe('fixed');
    expect(new Date(fixed.decided_at ?? '').toISOString()).toBe(iso(LATER));
    expect(fixed.decided_by).toBeNull();
    const changes = await reportChanges(bundleId);
    expect(changes.map(({ row_key, op, before }) => ({ row_key, op, before }))).toEqual([
      { row_key: { id: r1.id }, op: 'update', before: { status: 'open', decided_at: null } },
    ]);
    expect(r1.userId).not.toBeNull();
    expect(changes[0]?.text).not.toContain(String(r1.userId));
  });

  it('unlisted reports stay open', async () => {
    const r1 = await openReport();
    const r2 = await insertFieldReport(getTestDb(), { officeId: civicId('offices', O) });
    await load(input(1), [resolution(r1.id, O)], LATER);
    expect((await report(r2.id)).status).toBe('open');
  });

  it('decided reports are left alone', async () => {
    await openReport();
    const admin = await insertUser(getTestDb());
    const decidedAt = new Date('2027-01-15T12:00:00Z');
    const r3 = await insertFieldReport(getTestDb(), {
      officeId: civicId('offices', O),
      status: 'rejected',
      decidedBy: admin.id,
      decidedAt,
    });
    const before = await report(r3.id);
    const { bundleId, result } = await load(input(1), [resolution(r3.id, O)], LATER);
    expect(result.status).toBe('loaded');
    expect(await report(r3.id)).toEqual(before);
    expect(before.decided_by).toBe(admin.id);
    expect(await reportChanges(bundleId)).toEqual([]);
  });

  it('an unknown id is ignored', async () => {
    await openReport();
    const { bundleId, result } = await load(input(1), [resolution(newId(), O)], LATER);
    expect(result.status).toBe('loaded');
    expect(await reportChanges(bundleId)).toEqual([]);
    expect(result.stats.counts.field_reports).toEqual({
      rows: 1,
      inserted: 0,
      updated: 0,
      retired: 0,
    });
  });

  it('a report on another office is left alone', async () => {
    await openReport();
    const r4 = await insertFieldReport(getTestDb(), { officeId: civicId('offices', P) });
    const { bundleId } = await load(input(1), [resolution(r4.id, O)], LATER);
    expect((await report(r4.id)).status).toBe('open');
    expect(await reportChanges(bundleId)).toEqual([]);
  });

  it('a resolution naming a missing office rejects', async () => {
    const r1 = await openReport();
    const { result } = await load(input(1), [resolution(r1.id, 'zz-fixture-seat-999')], LATER);
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.find((gate) => !gate.passed)?.name).toBe('references');
    expect((await report(r1.id)).status).toBe('open');
  });

  it('two rows for one report reject as a duplicate key', async () => {
    const r1 = await openReport();
    const { result } = await load(input(1), [resolution(r1.id, O), resolution(r1.id, O)], LATER);
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.find((gate) => !gate.passed)?.name).toBe('references');
  });

  it('revert reopens', async () => {
    const r1 = await openReport();
    const { bundleId } = await load(input(1), [resolution(r1.id, O)], LATER);
    expect((await report(r1.id)).status).toBe('fixed');
    await revertBundle(getTestDb(), bundleId, LAST);
    const reopened = await report(r1.id);
    expect(reopened.status).toBe('open');
    expect(reopened.decided_at).toBeNull();
    expect(reopened.decided_by).toBeNull();
  });

  it('filings bundles never fix', async () => {
    const r1 = await openReport();
    const { bundleId } = await load(input(1), [resolution(r1.id, O)], LATER);
    await revertBundle(getTestDb(), bundleId, LATER);
    expect((await report(r1.id)).status).toBe('open');
    // A filings bundle carries no resolutions file and runs neither milestone 11 step.
    const filings: FixtureBundleInput = {
      version: version(2, 'filings'),
      files: {},
      manifest: { kind: 'filings', geometry_version: null },
    };
    const loaded = await load(filings, null, LAST);
    expect((await report(r1.id)).status).toBe('open');
    expect(await reportChanges(loaded.bundleId)).toEqual([]);
  });

  it('stats count the file', async () => {
    const r1 = await openReport();
    const { result } = await load(input(1), [resolution(r1.id, O)], LATER);
    expect(result.stats.counts.field_reports).toEqual({
      rows: 1,
      inserted: 0,
      updated: 1,
      retired: 0,
    });
    expect(result.stats.counts.field_report_resolutions).toBeUndefined();
  });

  it(`a revision ${String(BEFORE_RESOLUTIONS)} bundle skips the step`, async () => {
    const r1 = await openReport();
    const { bundleId, result } = await load(
      input(1, { schema_revision: BEFORE_RESOLUTIONS }),
      null,
      LATER,
    );
    expect(result.status).toBe('loaded');
    expect((await report(r1.id)).status).toBe('open');
    expect(await reportChanges(bundleId)).toEqual([]);
    expect(result.stats.counts.field_reports).toBeUndefined();
  });
});
