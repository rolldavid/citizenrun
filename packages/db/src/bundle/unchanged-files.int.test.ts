import { createHash } from 'node:crypto';
import { civicId, electionKey, officeholderKey, rosterPersonKey } from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SAMPLE_MANIFEST_PATH } from '../seed/steps/020-sample-bundle.ts';
import {
  fixtureEnqueue,
  fixtureJobs,
  fixtureVersion,
  getTestDb,
  insertRemovalRequest,
  insertSuppression,
  loadFixture,
  resetDb,
  resetStorage,
  testDataBucketClient,
  testMediaStore,
  writeFixtureBundle,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureRows } from '../testing/index.ts';
import { createMediaAssetWriter } from './assets.ts';
import { insertLoadingBundle, loadBundle, restageForMatch, revertBundle } from './load.ts';
import type { LoadResult } from './load.ts';
import { matchFilings } from './match.ts';
import { bucketReader, diskReader } from './reader.ts';
import type { BundleReader } from './reader.ts';
import { liftTakedown } from './takedown.ts';
import { CALENDAR_FILES } from './unchanged-files.ts';

// D-1135: a file whose checksum equals that of the live edition is not staged. Each case is about a
// way in which a table could be left wrong by a file that was not read.

const TODAY = '2027-01-15';
const GEOMETRY = fixtureVersion('2027-01-15T11:30:00Z', 'geometry');
const LOAD_TIMEOUT_MS = 300_000;

type Row = Record<string, unknown>;

const rowsOf = (rows: FixtureRows, file: keyof FixtureRows): Row[] => {
  const found = rows[file];
  if (found === undefined) throw new Error('No such file in the fixture.');
  return found;
};

const seat = (n: number): string => `zz-fixture-seat-${String(n).padStart(3, '0')}`;
const officeId = (n: number): string => civicId('offices', seat(n));

/** The fixture edition, with one past result an office. */
const edition = (offices = 20): FixtureRows => zzBundle({ today: TODAY, offices, results: 1 });

/** Loads a fixture edition at `at`, all on the loader's day of 2027-01-15. */
async function load(
  at: string,
  files: FixtureRows,
  approved = false,
): Promise<{ bundleId: string; manifestKey: string; result: LoadResult }> {
  return loadFixture(
    getTestDb(),
    {
      version: fixtureVersion(at, 'full'),
      files,
      geometry: { ...zzGeometry(), version: GEOMETRY },
    },
    { approved },
  );
}

async function one<T extends Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T> {
  const [row] = await getTestDb().execute<T>(query, 'objects');
  if (row === undefined) throw new Error('No row.');
  return row;
}

async function holdersOf(n: number): Promise<string[]> {
  const rows = await getTestDb().execute<{ name: string }>(
    sql`select p.name from officeholders h join people p on p.id = h.person_id
        where h.office_id = ${officeId(n)}::uuid order by p.name`,
    'objects',
  );
  return rows.map((row) => row.name);
}

async function changedAt(n: number): Promise<string> {
  const row = await one<{ at: string }>(
    sql`select changed_at::text as at from offices where id = ${officeId(n)}::uuid`,
  );
  return new Date(row.at).toISOString();
}

async function stagedRows(bundleId: string, file: string): Promise<number> {
  const row = await one<{ n: number }>(
    sql`select count(*)::int as n from staging.bundle_rows
        where bundle_id = ${bundleId}::uuid and file = ${file}`,
  );
  return row.n;
}

/** The edition with the holder of seat `n` replaced by a new person. */
function withNewHolder(rows: FixtureRows, n: number): FixtureRows {
  const key = rosterPersonKey(seat(n), 'fixture-successor');
  const model = rowsOf(rows, 'people')[0];
  const holder = rowsOf(rows, 'officeholders').find((row) => row.office_key === seat(n));
  return {
    ...rows,
    people: [
      ...rowsOf(rows, 'people'),
      {
        ...model,
        source_key: key,
        slug: `fixture-successor-${String(n)}`,
        name: `Fixture Successor ${String(n)}`,
        photo: null,
        origin: { created_by: 'bundle', key, datasets: ['census-gus'] },
      },
    ],
    officeholders: [
      ...rowsOf(rows, 'officeholders').filter((row) => row.office_key !== seat(n)),
      { ...holder, source_key: officeholderKey(seat(n), key, null), person_key: key },
    ],
  };
}

beforeEach(async () => {
  await resetStorage();
});

describe('a load that leaves out unchanged files', () => {
  it(
    'stages none of them, says which, and changes nothing',
    { timeout: LOAD_TIMEOUT_MS },
    async () => {
      const rows = edition();
      const first = await load('2027-01-15T12:00:00Z', rows);
      expect(first.result.status).toBe('loaded');
      expect(first.result.stats.skipped_files).toBeUndefined();
      const second = await load('2027-01-15T13:00:00Z', rows);
      expect(second.result.status).toBe('loaded');
      expect(second.result.stats.skipped_files).toEqual(
        [
          ...CALENDAR_FILES.filter((name) => rows[name as keyof FixtureRows] !== undefined),
          'results',
        ].sort(),
      );
      expect(second.result.stats.counts.offices).toBeUndefined();
      expect(second.result.stats.counts.people?.rows).toBe(20);
      const changes = await one<{ n: number }>(
        sql`select count(*)::int as n from bundle_changes where bundle_id = ${second.bundleId}::uuid`,
      );
      expect(changes.n).toBe(0);
      // The one after compares with the second, which has the checksum of every file, read or not.
      const third = await load('2027-01-15T14:00:00Z', rows);
      expect(third.result.stats.skipped_files).toEqual(second.result.stats.skipped_files);
    },
  );

  it('an office that became empty loses its holder', { timeout: LOAD_TIMEOUT_MS }, async () => {
    const rows = edition();
    await load('2027-01-15T12:00:00Z', rows);
    expect(await holdersOf(7)).toEqual(['Fixture Holder 007']);
    const { bundleId, result } = await load('2027-01-15T13:00:00Z', {
      ...rows,
      officeholders: rowsOf(rows, 'officeholders').filter((row) => row.office_key !== seat(7)),
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.skipped_files).toContain('offices');
    expect(await holdersOf(7)).toEqual([]);
    expect(await holdersOf(8)).toEqual(['Fixture Holder 008']);
    // A revert finds the holder in what the load recorded.
    await revertBundle(getTestDb(), bundleId, new Date('2027-01-15T14:00:00Z'));
    expect(await holdersOf(7)).toEqual(['Fixture Holder 007']);
  });

  it(
    'after a revert compares with the live edition, not the newest',
    { timeout: LOAD_TIMEOUT_MS },
    async () => {
      const rows = edition();
      await load('2027-01-15T12:00:00Z', rows);
      const retitled: FixtureRows = {
        ...rows,
        offices: rowsOf(rows, 'offices').map((row) =>
          row.source_key === seat(3) ? { ...row, title: 'Fixture Seat Renamed' } : row,
        ),
      };
      const newest = await load('2027-01-15T13:00:00Z', retitled);
      expect(newest.result.stats.skipped_files).toBeUndefined();
      await revertBundle(getTestDb(), newest.bundleId, new Date('2027-01-15T14:00:00Z'));
      const title = () =>
        one<{ title: string }>(sql`select title from offices where id = ${officeId(3)}::uuid`);
      expect((await title()).title).not.toBe('Fixture Seat Renamed');
      // Every file is the reverted edition's. Compared with that one, nothing would be read.
      const again = await load('2027-01-15T15:00:00Z', retitled);
      expect(again.result.status).toBe('loaded');
      expect((await title()).title).toBe('Fixture Seat Renamed');
    },
  );

  it(
    'the first load after a revert reads every file, the next one skips again',
    { timeout: LOAD_TIMEOUT_MS },
    async () => {
      const rows = edition();
      await load('2027-01-15T12:00:00Z', rows);
      const newer = await load('2027-01-15T13:00:00Z', withNewHolder(rows, 2));
      await revertBundle(getTestDb(), newer.bundleId, new Date('2027-01-15T14:00:00Z'));
      const after = await load('2027-01-15T15:00:00Z', rows);
      expect(after.result.stats.skipped_files).toBeUndefined();
      const next = await load('2027-01-15T16:00:00Z', rows);
      expect(next.result.stats.skipped_files).toContain('offices');
    },
  );

  it('the match does not read a skipped file again', { timeout: LOAD_TIMEOUT_MS }, async () => {
    const db = getTestDb();
    const rows = edition();
    await load('2027-01-15T12:00:00Z', rows);
    const { bundleId, manifestKey, result } = await load('2027-01-15T13:00:00Z', rows);
    expect(result.stats.skipped_files).toContain('results');
    expect(await stagedRows(bundleId, 'results')).toBe(0);
    const read: string[] = [];
    const inner = bucketReader(testDataBucketClient(), manifestKey);
    const reader: BundleReader = {
      readManifest: (path) => inner.readManifest(path),
      bytes: (path, expected) => inner.bytes(path, expected),
      lines: (path, expected) => {
        read.push(path);
        return inner.lines(path, expected);
      },
    };
    await restageForMatch(db, reader, 'manifest.json', bundleId);
    expect(read).toEqual([]);
    expect(await stagedRows(bundleId, 'results')).toBe(0);
    // Neither is filings when a load says it left that out.
    await db.execute(
      sql`update data_bundles set stats = stats || '{"skipped_files": ["filings", "results"]}'::jsonb
          where id = ${bundleId}::uuid`,
    );
    await restageForMatch(db, reader, 'manifest.json', bundleId);
    expect(read).toEqual([]);
    const matched = await matchFilings(db, bundleId, {
      approved: false,
      now: new Date('2027-01-15T13:10:00Z'),
      enqueue: await fixtureEnqueue(),
    });
    expect(matched.status).toBe('matched');
    expect(matched.match.results_closed).toBe(0);
  });

  it(
    'changed_at moves when only a holder or a result changed',
    { timeout: LOAD_TIMEOUT_MS },
    async () => {
      const rows = edition();
      await load('2027-01-15T12:00:00Z', rows);
      const before = await changedAt(9);
      const older = rowsOf(rows, 'results').find((row) => row.office_key === seat(5));
      const { result } = await load('2027-01-15T13:00:00Z', {
        ...withNewHolder(rows, 4),
        results: [
          ...rowsOf(rows, 'results'),
          {
            ...older,
            election_date: '2020-11-03',
            source_key: electionKey(seat(5), '2020-11-03', 'general', null),
          },
        ],
      });
      expect(result.stats.skipped_files).toContain('offices');
      expect(result.stats.skipped_files).not.toContain('results');
      expect(await holdersOf(4)).toEqual(['Fixture Successor 4']);
      expect(await changedAt(4)).toBe('2027-01-15T13:00:00.000Z');
      expect(await changedAt(5)).toBe('2027-01-15T13:00:00.000Z');
      expect(await changedAt(9)).toBe(before);
    },
  );

  it('the hold on changed offices counts them', { timeout: LOAD_TIMEOUT_MS }, async () => {
    const rows = edition();
    await load('2027-01-15T12:00:00Z', rows);
    // 5 of 20 offices is over a fifth.
    const changed = [1, 2, 3, 4, 5].reduce((next, n) => withNewHolder(next, n), rows);
    const held = await load('2027-01-15T13:00:00Z', changed);
    expect(held.result.stats.skipped_files).toContain('offices');
    expect(held.result.status).toBe('held');
    expect(held.result.stats.holds).toEqual(['offices_changed:ZZ']);
    expect(await holdersOf(1)).toEqual(['Fixture Holder 001']);
    // 4 of 20 is not.
    const four = [1, 2, 3, 4].reduce((next, n) => withNewHolder(next, n), rows);
    expect((await load('2027-01-15T14:00:00Z', four)).result.status).toBe('loaded');
  });

  it(
    'references are checked against the live rows of the skipped file',
    { timeout: LOAD_TIMEOUT_MS },
    async () => {
      const full = edition();
      // Seat 20 is in the database and retired: the live edition does not have it.
      const without = (file: keyof FixtureRows) =>
        rowsOf(full, file).filter((row) => row.office_key !== seat(20));
      const rows: FixtureRows = {
        ...full,
        offices: rowsOf(full, 'offices').filter((row) => row.source_key !== seat(20)),
        office_powers: without('office_powers'),
        elections: without('elections'),
        filing_tracks: rowsOf(full, 'filing_tracks').filter(
          (row) => !String(row.election_key).startsWith(seat(20)),
        ),
        officeholders: without('officeholders'),
        results: without('results'),
      };
      await load('2027-01-15T12:00:00Z', full);
      const live = await load('2027-01-15T13:00:00Z', rows, true);
      expect(live.result.status).toBe('loaded');
      const named = await load('2027-01-15T14:00:00Z', {
        ...rows,
        officeholders: rowsOf(full, 'officeholders'),
      });
      expect(named.result.stats.skipped_files).toContain('offices');
      expect(named.result.status).toBe('rejected');
      expect(named.result.stats.gates.filter((gate) => !gate.passed)).toEqual([
        { name: 'references', passed: false, detail: 'officeholders:20 office_key' },
      ]);
      // An office no row names at all fails as before.
      const unknown = await load('2027-01-15T15:00:00Z', {
        ...rows,
        results: rowsOf(rows, 'results').map((row, index) =>
          index === 0
            ? {
                ...row,
                office_key: 'zz-no-such-seat',
                source_key: electionKey(
                  'zz-no-such-seat',
                  String(row.election_date),
                  'general',
                  null,
                ),
              }
            : row,
        ),
      });
      expect(unknown.result.status).toBe('rejected');
      expect(unknown.result.stats.gates.find((gate) => !gate.passed)?.name).toBe('references');
    },
  );
});

describe('a load reads every file', () => {
  const skipped = async (at: string, rows: FixtureRows): Promise<string[]> => {
    const { result } = await load(at, rows);
    expect(result.status).toBe('loaded');
    return result.stats.skipped_files ?? [];
  };

  /** An edition whose offices say where to file. */
  const withPlaces = (): FixtureRows => {
    const rows = edition();
    const offices = rowsOf(rows, 'offices').map((row) => ({
      ...row,
      where_to_file: 'Fixture Clerk, 1 Fixture Street',
    }));
    return { ...rows, offices };
  };

  it('on the first load of a day', { timeout: LOAD_TIMEOUT_MS }, async () => {
    const rows = edition(4);
    await load('2027-01-15T12:00:00Z', rows);
    // 10:59 UTC the next morning is still the same day in Pago Pago, 11:01 is not.
    expect(await skipped('2027-01-16T10:59:00Z', rows)).toContain('offices');
    expect(await skipped('2027-01-16T11:01:00Z', rows)).toEqual([]);
    expect(await skipped('2027-01-16T12:00:00Z', rows)).toContain('offices');
  });

  it('of results, when the edition has contact points', { timeout: LOAD_TIMEOUT_MS }, async () => {
    // A contact point is refused by the names in the results file, so that file has to be staged.
    const rows: FixtureRows = { ...edition(4), contact_points: [] };
    await load('2027-01-15T12:00:00Z', rows);
    const names = await skipped('2027-01-15T13:00:00Z', rows);
    expect(names).toContain('offices');
    expect(names).not.toContain('results');
  });

  it('when one calendar file changed', { timeout: LOAD_TIMEOUT_MS }, async () => {
    const rows = edition(4);
    await load('2027-01-15T12:00:00Z', rows);
    const powers = rowsOf(rows, 'office_powers').map((row) => ({ ...row, relevance: 2 }));
    expect(await skipped('2027-01-15T13:00:00Z', { ...rows, office_powers: powers })).toEqual([]);
  });

  it(
    'when an admin takes down, corrects or merges, and when that is taken back',
    { timeout: LOAD_TIMEOUT_MS },
    async () => {
      const db = getTestDb();
      const rows = withPlaces();
      const place = () =>
        one<{ where_to_file: string | null }>(
          sql`select where_to_file from offices where id = ${officeId(1)}::uuid`,
        );
      await load('2027-01-15T12:00:00Z', rows);
      const original = (await place()).where_to_file;
      expect(original).not.toBeNull();
      await insertSuppression(db, {
        targetTable: 'offices',
        targetKey: seat(1),
        field: 'where_to_file',
      });
      expect(await skipped('2027-01-15T13:00:00Z', rows)).toEqual([]);
      expect((await place()).where_to_file).toBeNull();
      expect(await skipped('2027-01-15T14:00:00Z', rows)).toContain('offices');
      // Lifted: what the takedown removed comes back with the next load, though its file is the same.
      await db.execute(sql`delete from suppressions`);
      expect(await skipped('2027-01-15T15:00:00Z', rows)).toEqual([]);
      expect((await place()).where_to_file).toBe(original);
      await db.execute(
        sql`update offices set title = 'By an admin', overrides = '{"title": {"role": "admin"}}'::jsonb
          where id = ${officeId(1)}::uuid`,
      );
      expect(await skipped('2027-01-15T16:00:00Z', rows)).toEqual([]);
      expect(await skipped('2027-01-15T17:00:00Z', rows)).toContain('offices');
    },
  );

  const placeOfFiling = async (): Promise<string | null> =>
    (
      await one<{ place: string | null }>(
        sql`select where_to_file as place from offices where id = ${officeId(1)}::uuid`,
      )
    ).place;

  /** Takes the place of filing of seat 1 down, as an upheld request does, and lifts that again. */
  async function takeDownAndLift(): Promise<void> {
    const db = getTestDb();
    const request = await insertRemovalRequest(db, { kind: 'correction', status: 'upheld' });
    await db.transaction(async (tx) => {
      await insertSuppression(tx, {
        targetTable: 'offices',
        targetKey: seat(1),
        field: 'where_to_file',
        requestId: request.id,
      });
      await tx.execute(
        sql`update offices set where_to_file = null,
                   overrides = overrides || '{"where_to_file": {"value": null, "suppressed": true}}'::jsonb
            where id = ${officeId(1)}::uuid`,
      );
    });
    const lifted = await db.transaction((tx) => liftTakedown(tx, { requestId: request.id }));
    expect(lifted).toHaveLength(1);
  }

  it(
    'when a takedown was made and lifted since the live edition',
    { timeout: LOAD_TIMEOUT_MS },
    async () => {
      const rows = withPlaces();
      await load('2027-01-15T12:00:00Z', rows);
      const original = await placeOfFiling();
      expect(original).not.toBeNull();
      await takeDownAndLift();
      expect(await placeOfFiling()).toBeNull();
      expect(await skipped('2027-01-15T13:00:00Z', rows)).toEqual([]);
      expect(await placeOfFiling()).toBe(original);
      expect(await skipped('2027-01-15T14:00:00Z', rows)).toContain('offices');
    },
  );

  it(
    'when a takedown was made and lifted while the live edition was loading',
    { timeout: LOAD_TIMEOUT_MS },
    async () => {
      const db = getTestDb();
      const rows = withPlaces();
      await load('2027-01-15T12:00:00Z', rows);
      const original = await placeOfFiling();
      expect(original).not.toBeNull();
      const version = fixtureVersion('2027-01-15T13:00:00Z', 'full');
      const { manifestKey } = await writeFixtureBundle({
        version,
        files: rows,
        geometry: { ...zzGeometry(), version: GEOMETRY },
      });
      const bundleId =
        (await db.transaction((tx) => insertLoadingBundle(tx, { version, kind: 'full' }))) ?? '';
      const inner = bucketReader(testDataBucketClient(), manifestKey);
      let acted = false;
      const during = await loadBundle(
        db,
        {
          readManifest: (path) => inner.readManifest(path),
          bytes: (path, expected) => inner.bytes(path, expected),
          // The first file is read once the load has chosen what it leaves out.
          async *lines(path, expected) {
            if (!acted) {
              acted = true;
              await takeDownAndLift();
            }
            yield* inner.lines(path, expected);
          },
        },
        'manifest.json',
        {
          bundleId,
          approved: false,
          now: new Date('2027-01-15T13:00:00Z'),
          enqueue: await fixtureEnqueue(),
          media: createMediaAssetWriter(testMediaStore()),
        },
      );
      expect(acted).toBe(true);
      expect(during.stats.skipped_files).toContain('offices');
      expect(await placeOfFiling()).toBeNull();
      expect(await skipped('2027-01-15T14:00:00Z', rows)).toEqual([]);
      expect(await placeOfFiling()).toBe(original);
    },
  );

  it(
    'after a revert, also when the reverted edition was then loaded again and refused',
    { timeout: LOAD_TIMEOUT_MS },
    async () => {
      const db = getTestDb();
      const rows = edition(4);
      await load('2027-01-15T12:00:00Z', rows);
      const newer = await load('2027-01-15T13:00:00Z', rows);
      await revertBundle(db, newer.bundleId, new Date('2027-01-15T13:30:00Z'));
      await db.execute(
        sql`update data_bundles set status = 'rejected' where id = ${newer.bundleId}::uuid`,
      );
      expect(await skipped('2027-01-15T14:00:00Z', rows)).toEqual([]);
    },
  );

  it(
    'when the live edition is held, or was loaded by the code before',
    { timeout: LOAD_TIMEOUT_MS },
    async () => {
      const db = getTestDb();
      const rows = edition(4);
      const first = await load('2027-01-15T12:00:00Z', rows);
      await db.execute(
        sql`update data_bundles set status = 'held' where id = ${first.bundleId}::uuid`,
      );
      expect(await skipped('2027-01-15T13:00:00Z', rows)).toEqual([]);
      await db.execute(sql`update data_bundles set stats = stats - 'source_files'`);
      expect(await skipped('2027-01-15T14:00:00Z', rows)).toEqual([]);
    },
  );
});

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

type Edits = Readonly<Partial<Record<string, (rows: Row[]) => Row[]>>>;

/** The sample edition on disk as another edition, with the rows of some files changed. */
function editedSample(version: string, edits: Edits): BundleReader {
  const disk = diskReader(SAMPLE_MANIFEST_PATH);
  const edited = new Map<string, string[]>();
  let published: BundleManifest | null = null;
  return {
    async readManifest(path) {
      const manifest = await disk.readManifest(path);
      if (path !== 'manifest.json') return manifest;
      if (published !== null) return published;
      const files = [];
      for (const file of manifest.files) {
        const edit = edits[file.name];
        if (edit === undefined) {
          files.push(file);
          continue;
        }
        const rows: Row[] = [];
        for await (const line of disk.lines(file.path, file)) rows.push(JSON.parse(line) as Row);
        const lines = edit(rows).map((row) => JSON.stringify(row));
        edited.set(file.path, lines);
        files.push({ ...file, sha256: sha(lines.join('\n')), rows: lines.length });
      }
      published = { ...manifest, version, files };
      return published;
    },
    lines(path, expected) {
      const lines = edited.get(path);
      if (lines === undefined) return disk.lines(path, expected);
      return {
        [Symbol.asyncIterator]() {
          const each = lines[Symbol.iterator]();
          return { next: () => Promise.resolve(each.next()) };
        },
      };
    },
    bytes: (path, expected) => disk.bytes(path, expected),
  };
}

/** Every table a load writes, row by row, without the times at which a run of this test made them. */
const COMPARED_TABLES = [
  'jurisdictions',
  'districts',
  'district_registrations',
  'district_fallbacks',
  'zip_centroids',
  'offices',
  'office_powers',
  'office_pay_years',
  'contact_points',
  'elections',
  'filing_tracks',
  'people',
  'person_aliases',
  'given_name_aliases',
  'officeholders',
  'results',
  'powers',
  'search_synonyms',
  'forms',
  'parties',
  'elector_contests',
  'finance_report_deadlines',
  'campaign_links',
  'legislative_committees',
  'committee_memberships',
] as const;

/**
 * The map shapes, which the first load draws and an edition of the same shapes leaves alone. Two
 * draws of one shape need not start at the same corner, so they are compared within a run.
 */
async function shapesNow(): Promise<Record<string, unknown>> {
  return one(
    sql`select (select md5(string_agg(d::text, '|' order by d.district_id, d.zoom_band)) from district_display d) as bands,
               (select md5(string_agg(p::text, '|' order by p.id)) from district_parts p) as parts`,
  );
}

async function tablesNow(bundleId: string): Promise<Record<string, string[]>> {
  const db = getTestDb();
  const tables: Record<string, string[]> = {};
  for (const table of COMPARED_TABLES) {
    // `tile_id` is counted up as rows are first written, in an order no query promises.
    const rows = await db.execute<{ row: string }>(
      sql`select (to_jsonb(t) - 'created_at' - 'tile_id')::text as row
          from ${sql.identifier(table)} t order by 1`,
      'objects',
    );
    tables[table] = rows.map((row) => row.row);
  }
  const changes = await db.execute<{ row: string }>(
    sql`select concat_ws(' ', table_name, row_key::text, op, before::text) as row
        from bundle_changes where bundle_id = ${bundleId}::uuid order by 1`,
    'objects',
  );
  tables.bundle_changes = changes.map((row) => row.row);
  return tables;
}

describe('the sample edition with a few changed rows', () => {
  type PowerState = { id: string; phrases: string[]; search: string | null };
  let powers: PowerState[] = [];

  beforeEach(async () => {
    powers = await getTestDb().execute<PowerState>(
      sql`select id, phrases, search::text as search from powers`,
      'objects',
    );
  });

  const restorePowers = () =>
    getTestDb().execute(
      sql`update powers p set phrases = s.phrases, search = s.search::tsvector
          from (select * from jsonb_to_recordset(${JSON.stringify(powers)}::jsonb)
                as x(id text, phrases text[], search text)) s
          where p.id = s.id`,
    );

  afterEach(async () => {
    await restorePowers();
  });

  const START = new Date('2027-03-05T12:00:00.000Z');
  const FIRST_CHECK = '2027-03-05T06:00:00.000Z';
  const CHECKED = '2027-03-05T18:00:00.000Z';

  /** Moves every check time of the rows of a file, as each edition does. */
  const checkedAt =
    (at: string) =>
    (rows: Row[]): Row[] =>
      rows.map(
        (row) =>
          JSON.parse(
            JSON.stringify(row).replace(/"checked_at":"[^"]*"/g, `"checked_at":"${at}"`),
          ) as Row,
      );
  const calendarChecked = (at: string): Edits => ({
    offices: checkedAt(at),
    elections: checkedAt(at),
    filing_tracks: checkedAt(at),
  });

  /** The live edition: check times twelve hours on, so that its offices wait with the first ones. */
  const NIGHT: Edits = calendarChecked(CHECKED);

  /** The day's edition: a seat emptied, a holder gone from a second one's row, people and results changed. */
  const DAY: Edits = {
    ...NIGHT,
    officeholders: (rows) =>
      rows.slice(1).map((row, index) => (index === 0 ? { ...row, until: '2027-03-01' } : row)),
    people: (rows) =>
      rows.map((row, index) =>
        index === 3 ? { ...row, website: 'https://example.test/fixture' } : row,
      ),
    person_aliases: (rows) => rows.slice(1),
    results: (rows) => [
      ...rows.map((row, index) => (index === 0 ? { ...row, certified: !row.certified } : row)),
      {
        ...rows[1],
        election_date: '1998-11-03',
        election_key: null,
        source_key: electionKey(String(rows[1]?.office_key), '1998-11-03', 'general', null),
        kind: 'general',
        party: null,
        yes_votes: null,
        no_votes: null,
        retained: null,
      },
    ],
  };

  async function loadSample(version: string, edits: Edits, now: Date) {
    const db = getTestDb();
    const bundleId = await db.transaction((tx) =>
      insertLoadingBundle(tx, { version, kind: 'full' }),
    );
    if (bundleId === null) throw new Error('No bundle row.');
    const result = await loadBundle(db, editedSample(version, edits), 'manifest.json', {
      bundleId,
      approved: true,
      now,
      enqueue: await fixtureEnqueue(),
      media: createMediaAssetWriter(testMediaStore()),
    });
    expect(result.status).toBe('loaded');
    return { bundleId, result };
  }

  /** The three editions one after another; `reading` makes the last one read every file. */
  async function threeEditions(reading: boolean) {
    await loadSample('sample-20270305T120000Z-full', calendarChecked(FIRST_CHECK), START);
    const shapes = await shapesNow();
    expect(shapes.bands).not.toBeNull();
    await loadSample('sample-20270305T180000Z-full', NIGHT, new Date('2027-03-05T18:00:00Z'));
    if (reading) {
      await getTestDb().execute(sql`update data_bundles set stats = stats - 'source_files'`);
    }
    const last = await loadSample(
      'sample-20270305T230000Z-full',
      DAY,
      new Date('2027-03-05T23:00:00Z'),
    );
    expect(await shapesNow()).toEqual(shapes);
    return { ...last, tables: await tablesNow(last.bundleId) };
  }

  it(
    'leaves the same tables whether its unchanged files are read or not',
    { timeout: 2 * LOAD_TIMEOUT_MS },
    async () => {
      const skipping = await threeEditions(false);
      expect(skipping.result.stats.skipped_files).toContain('offices');
      expect(skipping.result.stats.skipped_files).toContain('filing_tracks');
      expect(skipping.tables.bundle_changes?.length).toBeGreaterThan(4);
      const scored = (await fixtureJobs(getTestDb(), 'score.offices')).length;
      expect(scored).toBeGreaterThan(0);

      await restorePowers();
      await resetDb();
      await resetStorage();
      const reading = await threeEditions(true);
      expect(reading.result.stats.skipped_files).toBeUndefined();
      expect(reading.result.stats.counts.offices?.rows).toBeGreaterThan(200);
      for (const [table, rows] of Object.entries(reading.tables)) {
        expect(skipping.tables[table], table).toEqual(rows);
      }
      // The comparison is of something: offices whose holder alone changed still wait.
      const waiting = await one<{ n: number }>(
        sql`select count(*)::int as n from offices o
            where o.changed_at >= '2027-03-05T23:00:00Z'::timestamptz
              and to_jsonb(o)::text like ${`%${FIRST_CHECK}%`}`,
      );
      expect(waiting.n).toBeGreaterThan(0);
    },
  );
});
