import { createHash } from 'node:crypto';
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import {
  CAMPAIGN_FIGURES_REVISION,
  COUNTY_SITE_REVISION,
  LOADER_SCHEMA_REVISION,
  civicId,
  createLogger,
  electionKey,
  newId,
  officeholderKey,
  zctaKey,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nameOffices, powerOffices, refreshOfficePowerTops } from '../sql/search.ts';
import {
  captureLogs,
  fixtureEnqueue,
  fixtureJobs,
  fixtureVersion,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertFollow,
  insertSuppression,
  insertUser,
  loadFixture,
  putTestObject,
  resetStorage,
  ringWkbHex,
  setUserDistricts,
  sha256Hex,
  snapshotCivic,
  squareWkbHex,
  testDataBucketClient,
  testMediaStore,
  writeFixtureBundle,
  zzBundle,
  zzGeometry,
  zzPhotoJpeg,
  GATE_FAULTS,
  HOLD_FAULTS,
} from '../testing/index.ts';
import {
  ZZ_DISTRICTS,
  ZZ_PHRASE_POWERS,
  ZZ_PHRASE_WORD,
  ZZ_SYNONYMS,
} from '../testing/bundle-fixtures.ts';
import type { FixtureBundleInput, FixtureRows } from '../testing/index.ts';
import { createMediaAssetWriter } from './assets.ts';
import {
  LOAD_ANALYZED_TABLES,
  insertLoadingBundle,
  loadBundle,
  markBundleRejected,
} from './load.ts';
import { revertBundle } from './revert.ts';
import { bucketReader } from './reader.ts';
import { clearStaging } from './stage.ts';
import { BundleStatsSchema } from './stats.ts';

// TEST-bundle-loader: loadBundle on fixture bundles in this worker's test buckets.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T06:00:00Z');
const LATER = new Date('2027-01-16T06:00:00Z');
const ALDER_DISTRICT = 'tiger:county:99001';
const BIRCH_DISTRICT = 'tiger:county:99003';

function version(minute: number): string {
  return fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full');
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function input(
  minute: number,
  files: FixtureRows = zzBundle({ today: TODAY }),
): FixtureBundleInput {
  return { version: version(minute), files: structuredClone(files), geometry: zzGeometry() };
}

function rowsOf(files: FixtureRows, file: keyof FixtureRows): Record<string, unknown>[] {
  const found = files[file];
  if (found === undefined) {
    throw new Error(`No ${file} rows.`);
  }
  return found;
}

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error('Expected exactly one item.');
  }
  return item;
}

async function query<T extends Record<string, unknown>>(
  text: ReturnType<typeof sql>,
): Promise<T[]> {
  return getTestDb().execute<T>(text, 'objects');
}

async function count(table: string): Promise<number> {
  const [row] = await query<{ n: number }>(
    sql`select count(*)::int as n from ${sql.identifier(table)}`,
  );
  return row?.n ?? -1;
}

async function changesOf(bundleId: string): Promise<
  {
    table_name: string;
    op: string;
    row_key: Record<string, string>;
    before: Record<string, unknown> | null;
  }[]
> {
  return query(
    sql`select table_name, op, row_key, before from bundle_changes where bundle_id = ${bundleId}::uuid order by id`,
  );
}

type OfficeTimes = {
  id: string;
  title: string;
  changed_at: string;
  updated_at: string;
  retired_at: string | null;
};

async function office(slug: string): Promise<OfficeTimes> {
  return only(
    await query<OfficeTimes>(
      sql`select id, title, ${iso('changed_at')} as changed_at, ${iso('updated_at')} as updated_at,
                 ${iso('retired_at')} as retired_at
          from offices where slug = ${slug}`,
    ),
  );
}

/** A timestamptz column as the ISO text Date.toISOString gives: the driver hands timestamps back as text here. */
function iso(column: string): ReturnType<typeof sql> {
  return sql`to_char(${sql.identifier(column)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

/** The ISO day `days` after a YYYY-MM-DD day. */
function shiftDay(day: unknown, days: number): string {
  return new Date(Date.parse(`${String(day)}T00:00:00.000Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function officeSlug(index: number): string {
  return `zz-fixture-seat-${String(index).padStart(3, '0')}`;
}

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

/** The words of any office's search vector that `search_words` should hold and does not. */
async function missingWords(): Promise<string[]> {
  const rows = await getTestDb().execute<{ word: string }>(
    sql`select distinct w.word from offices o cross join unnest(tsvector_to_array(o.search)) as w(word)
        where w.word not in (select word from search_words)`,
    'objects',
  );
  return rows.map((row) => row.word);
}

describe('loadBundle', () => {
  it('loads a ZZ bundle', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    const { bundleId, result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('loaded');

    const expected: Record<string, number> = {
      jurisdictions: 5,
      districts: 5,
      district_fallbacks: 1,
      offices: 20,
      office_powers: 20,
      elections: 40,
      filing_tracks: 40,
      people: 20,
      person_aliases: 20,
      given_name_aliases: 1,
      officeholders: 20,
    };
    for (const [table, rows] of Object.entries(expected)) {
      expect(await count(table), table).toBe(rows);
      expect(rowsOf(files, table as keyof FixtureRows)).toHaveLength(rows);
    }
    for (const table of [
      'jurisdictions',
      'districts',
      'offices',
      'elections',
      'filing_tracks',
      'people',
      'officeholders',
    ] as const) {
      const rows = await query<{ id: string; source_key: string }>(
        sql`select id, source_key from ${sql.identifier(table)}`,
      );
      for (const row of rows) {
        expect(row.id).toBe(civicId(table, row.source_key));
      }
    }
    expect(result.stats.counts.offices).toEqual({ rows: 20, inserted: 20, updated: 0, retired: 0 });

    const jobs = await fixtureJobs(db, 'score.issues');
    const job = only(jobs) as { scope: string; officeIds: string[] };
    expect(job.scope).toBe('offices');
    const officeIds = (await query<{ id: string }>(sql`select id from offices order by id`)).map(
      (row) => row.id,
    );
    expect([...job.officeIds].sort()).toEqual(officeIds);

    expect(await count('district_parts')).toBeGreaterThanOrEqual(4);
    expect(await count('zip_centroids')).toBe(1);
    const [staged] = await query<{ n: number }>(
      sql`select (select count(*) from staging.bundle_rows)::int + (select count(*) from staging.district_geometry)::int as n`,
    );
    expect(staged?.n).toBe(0);
    const [bundle] = await query<{ status: string; loaded_at: string }>(
      sql`select status, ${iso('loaded_at')} as loaded_at from data_bundles where id = ${bundleId}::uuid`,
    );
    expect(bundle).toEqual({ status: 'loaded', loaded_at: NOW.toISOString() });
    // The headline deadline is derived from the tracks.
    const [election] = await query<{ n: number }>(
      sql`select count(*)::int as n from elections where filing_deadline is null or deadline_basis <> 'computed'`,
    );
    expect(election?.n).toBe(0);
  });

  it('a full load enqueues score.offices once', async () => {
    const db = getTestDb();
    const { result } = await loadFixture(db, input(0), { now: NOW });
    expect(result.status).toBe('loaded');
    const jobs = await query<{ data: unknown; singleton_key: string | null }>(
      sql`select data, singleton_key from pgboss.job where name = 'score.offices'`,
    );
    expect(jobs).toEqual([
      { data: { scope: 'offices', reason: 'bundle' }, singleton_key: 'score-list' },
    ]);
    // Every office of a first load waits to be scored.
    expect(await count('offices_to_score')).toBe(20);
  });

  it('the score.offices send is inside the record transaction', async () => {
    const db = getTestDb();
    const fixture = input(0);
    const { manifestKey } = await writeFixtureBundle(fixture);
    const bundleId = await db.transaction((tx) =>
      insertLoadingBundle(tx, { version: fixture.version, kind: 'full' }),
    );
    if (bundleId === null) {
      throw new Error('No bundle row.');
    }
    const send = await fixtureEnqueue();
    // The load fails after its scoring sends: the record transaction rolls back with them.
    await expect(
      loadBundle(db, bucketReader(testDataBucketClient(), manifestKey), 'manifest.json', {
        bundleId,
        approved: false,
        now: NOW,
        enqueue: async (name, payload, options) => {
          const id = await send(name, payload, options);
          if (name === 'score.offices') {
            throw new Error('fixture failure after the scoring sends');
          }
          return id;
        },
        media: createMediaAssetWriter(testMediaStore()),
      }),
    ).rejects.toThrow('fixture failure after the scoring sends');
    expect(await fixtureJobs(db, 'score.offices')).toEqual([]);
    expect(await fixtureJobs(db, 'score.issues')).toEqual([]);
    // The rows are in place, so their offices wait for the next scoring, whichever load sends it.
    expect(await count('offices_to_score')).toBe(20);
    const [bundle] = await query<{ status: string }>(
      sql`select status from data_bundles where id = ${bundleId}::uuid`,
    );
    expect(bundle?.status).toBe('loading');
  });

  it('the written tables are analyzed before score.offices is sent', async () => {
    const db = getTestDb();
    const fixture = input(0);
    const { manifestKey } = await writeFixtureBundle(fixture);
    const bundleId = await db.transaction((tx) =>
      insertLoadingBundle(tx, { version: fixture.version, kind: 'full' }),
    );
    if (bundleId === null) {
      throw new Error('No bundle row.');
    }
    const [start] = await query<{ at: string }>(sql`select clock_timestamp()::text as at`);
    // The tables whose last analyze (manual or automatic) is not after the load began.
    const notAnalyzed = async (): Promise<string[]> => {
      const rows = await query<{ relname: string }>(
        sql`select t.name as relname
            from unnest(${sql.param([...LOAD_ANALYZED_TABLES])}::text[]) as t(name)
            left join pg_stat_user_tables s on s.schemaname = 'public' and s.relname = t.name
            where coalesce(greatest(s.last_analyze, s.last_autoanalyze), '-infinity')
                  < ${start?.at ?? 'infinity'}::timestamptz
            order by 1`,
      );
      return rows.map((row) => row.relname);
    };
    const send = await fixtureEnqueue();
    let atScoreSend: string[] | null = null;
    const result = await loadBundle(
      db,
      bucketReader(testDataBucketClient(), manifestKey),
      'manifest.json',
      {
        bundleId,
        approved: false,
        now: NOW,
        enqueue: async (name, payload, options) => {
          if (name === 'score.offices') {
            atScoreSend = await notAnalyzed();
          }
          return send(name, payload, options);
        },
        media: createMediaAssetWriter(testMediaStore()),
      },
    );
    expect(result.status).toBe('loaded');
    expect(atScoreSend).toEqual([]);
    expect(await notAnalyzed()).toEqual([]);
  });

  it('a rejected load enqueues no scoring', async () => {
    const db = getTestDb();
    const fixture = input(0);
    const offices = fixture.files.offices;
    const first = offices?.[0];
    if (first === undefined) {
      throw new Error('No office row.');
    }
    first.fixture_extra = 1;
    const { result } = await loadFixture(db, fixture, { now: NOW });
    expect(result.status).toBe('rejected');
    expect(await fixtureJobs(db, 'score.offices')).toEqual([]);
    expect(await fixtureJobs(db, 'score.issues')).toEqual([]);
  });

  it('a held load enqueues no scoring', async () => {
    const db = getTestDb();
    const entry = HOLD_FAULTS.find((candidate) => candidate.label === 'offices-over');
    if (entry === undefined) {
      throw new Error('No offices-over entry.');
    }
    const files = entry.first(TODAY);
    await loadFixture(db, input(0, files), { now: NOW });
    const before = await fixtureJobs(db, 'score.offices');
    expect(before).toHaveLength(1);
    const held = await loadFixture(db, entry.build(input(1, files), files), { now: LATER });
    expect(held.result.status).toBe('held');
    expect(await fixtureJobs(db, 'score.offices')).toEqual(before);
  });

  it('same bundle twice changes nothing', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0), { now: NOW });
    const before = await snapshotCivic(db);
    const jobsBefore = (await fixtureJobs(db, 'score.issues')).length;
    const { bundleId, result } = await loadFixture(db, input(1), { now: LATER });
    expect(result.status).toBe('loaded');
    expect(await changesOf(bundleId)).toEqual([]);
    expect(await snapshotCivic(db)).toEqual(before);
    expect((await fixtureJobs(db, 'score.issues')).length).toBe(jobsBefore);
    expect(result.stats.counts.offices).toEqual({ rows: 20, inserted: 0, updated: 0, retired: 0 });
  });

  it('a row a load does not change keeps its version and gets no lock', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const tables = [
      'jurisdictions',
      'districts',
      'offices',
      'elections',
      'filing_tracks',
      'people',
      'officeholders',
    ] as const;
    // xmin is the transaction that wrote the row, xmax the one that last locked it.
    const versions = async (): Promise<Map<string, string>> => {
      const out = new Map<string, string>();
      for (const table of tables) {
        const rows = await query<{ key: string; version: string }>(
          sql`select source_key as key, concat_ws(' ', ctid::text, xmin::text, xmax::text) as version
              from ${sql.identifier(table)}`,
        );
        for (const row of rows) {
          out.set(`${table} ${row.key}`, row.version);
        }
      }
      return out;
    };
    const before = await versions();
    const second = structuredClone(files);
    const election = rowsOf(second, 'elections')[0];
    if (election === undefined) {
      throw new Error('No election.');
    }
    election.turnout_class = 'standalone_local';
    const { result } = await loadFixture(db, input(1, second), { now: LATER });
    expect(result.status).toBe('loaded');
    const after = await versions();
    const moved = [...after].filter(([key, version]) => before.get(key) !== version);
    // The turnout class is material, so the election's office is marked too.
    expect(moved.map(([key]) => key).sort()).toEqual([
      `elections ${String(election.source_key)}`,
      `offices ${String(election.office_key)}`,
    ]);
  });

  it("a parent's new name reaches its offices' search, and its other changes leave them alone", async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const second = structuredClone(files);
    const parentKeys = [...new Set(rowsOf(second, 'offices').map((row) => row.jurisdiction_key))];
    const [renamedKey, countedKey] = parentKeys;
    const parent = (key: unknown): Record<string, unknown> => {
      const found = rowsOf(second, 'jurisdictions').find((row) => row.source_key === key);
      if (found === undefined) {
        throw new Error('No such jurisdiction.');
      }
      return found;
    };
    parent(renamedKey).name = 'Fixture Lighthouse';
    parent(countedKey).population = Number(parent(countedKey).population ?? 0) + 1;
    const { result } = await loadFixture(db, input(1, second), { now: LATER });
    expect(result.status).toBe('loaded');
    const slugsOf = (key: unknown): unknown[] =>
      rowsOf(second, 'offices')
        .filter((row) => row.jurisdiction_key === key)
        .map((row) => row.slug)
        .sort();
    const found = await query<{ slug: string }>(
      sql`select slug from offices where search @@ to_tsquery('english', 'lighthouse') order by slug`,
    );
    expect(found.map((row) => row.slug)).toEqual(slugsOf(renamedKey));
    expect(await missingWords()).toEqual([]);
    const written = await query<{ slug: string }>(
      sql`select slug from offices where updated_at = ${LATER.toISOString()}::timestamptz order by slug`,
    );
    expect(written.map((row) => row.slug)).toEqual(slugsOf(renamedKey));
  });

  it('retires, never deletes', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const gone = await office(officeSlug(1));
    const follow = await insertFollow(db, { targetId: gone.id });

    const second = structuredClone(files);
    const slug = officeSlug(1);
    const electionKeys = rowsOf(second, 'elections')
      .filter((row) => row.office_key === slug)
      .map((row) => row.source_key);
    second.offices = rowsOf(second, 'offices').filter((row) => row.source_key !== slug);
    second.office_powers = rowsOf(second, 'office_powers').filter((row) => row.office_key !== slug);
    second.elections = rowsOf(second, 'elections').filter((row) => row.office_key !== slug);
    second.filing_tracks = rowsOf(second, 'filing_tracks').filter(
      (row) => !electionKeys.includes(row.election_key),
    );
    second.officeholders = rowsOf(second, 'officeholders').filter((row) => row.office_key !== slug);
    const { bundleId, result } = await loadFixture(db, input(1, second), { now: LATER });
    expect(result.status).toBe('loaded');

    const retired = await office(slug);
    expect(retired.retired_at).toBe(LATER.toISOString());
    expect(await query(sql`select * from offices where id = ${gone.id}::uuid`)).toHaveLength(1);
    expect(
      await query(
        sql`select 1 from follows where follower_id = ${follow.followerId}::uuid and target_id = ${gone.id}::uuid`,
      ),
    ).toHaveLength(1);
    const elections = await query<{ retired_at: string | null }>(
      sql`select ${iso('retired_at')} as retired_at from elections where office_id = ${gone.id}::uuid`,
    );
    expect(elections).toEqual([
      { retired_at: LATER.toISOString() },
      { retired_at: LATER.toISOString() },
    ]);
    expect(
      await query(sql`select 1 from office_powers where office_id = ${gone.id}::uuid`),
    ).toEqual([]);
    expect(
      await query(
        sql`select 1 from filing_tracks t join elections e on e.id = t.election_id where e.office_id = ${gone.id}::uuid`,
      ),
    ).toEqual([]);

    const changes = await changesOf(bundleId);
    const deleted = (table: string) =>
      changes.filter((change) => change.table_name === table && change.op === 'delete');
    expect(deleted('office_powers').map((change) => change.row_key.office_id)).toEqual([gone.id]);
    expect(deleted('office_powers')[0]?.before).toMatchObject({
      power_id: 'zoning-land-use',
      relevance: 3,
    });
    expect(deleted('filing_tracks')).toHaveLength(2);
    expect(deleted('officeholders')).toHaveLength(1);
    expect(
      changes
        .filter((change) => change.op === 'retire')
        .map((change) => change.table_name)
        .sort(),
    ).toEqual(['elections', 'elections', 'offices']);
    expect(result.stats.counts.offices).toEqual({ rows: 19, inserted: 0, updated: 0, retired: 1 });
  });

  it('a reappearing row is un-retired', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const slug = officeSlug(2);
    const second = structuredClone(files);
    const electionKeys = rowsOf(second, 'elections')
      .filter((row) => row.office_key === slug)
      .map((row) => row.source_key);
    second.offices = rowsOf(second, 'offices').filter((row) => row.source_key !== slug);
    second.office_powers = rowsOf(second, 'office_powers').filter((row) => row.office_key !== slug);
    second.elections = rowsOf(second, 'elections').filter((row) => row.office_key !== slug);
    second.filing_tracks = rowsOf(second, 'filing_tracks').filter(
      (row) => !electionKeys.includes(row.election_key),
    );
    second.officeholders = rowsOf(second, 'officeholders').filter((row) => row.office_key !== slug);
    await loadFixture(db, input(1, second), { now: LATER });
    expect((await office(slug)).retired_at).not.toBeNull();

    const { bundleId, result } = await loadFixture(db, input(2, files), {
      now: new Date('2027-01-17T06:00:00Z'),
    });
    expect(result.status).toBe('loaded');
    const back = await office(slug);
    expect(back.retired_at).toBeNull();
    const update = (await changesOf(bundleId)).find(
      (change) => change.table_name === 'offices' && change.row_key.id === back.id,
    );
    expect(update?.op).toBe('update');
    expect(update?.before?.retired_at).not.toBeNull();
    expect(
      await query(sql`select 1 from office_powers where office_id = ${back.id}::uuid`),
    ).toHaveLength(1);
  });

  it('manual edits survive', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const admin = newId();
    const at = NOW.toISOString();
    await db.execute(
      sql`update offices set title = 'Fixture Corrected Title',
            overrides = jsonb_build_object('title', jsonb_build_object('value', 'Fixture Corrected Title',
              'suppressed', false, 'by', ${admin}::text, 'role', 'admin', 'at', ${at}::text))
          where slug = ${officeSlug(1)}`,
    );
    await db.execute(
      sql`update people set website = 'https://example.test/fixture-own-site',
            overrides = jsonb_build_object('website', jsonb_build_object('value', 'https://example.test/fixture-own-site',
              'suppressed', false, 'by', ${admin}::text, 'role', 'admin', 'at', ${at}::text))
          where slug = 'fixture-holder-001'`,
    );
    const owner = await insertUser(db);
    await db.execute(
      sql`update people set claimed_by = ${owner.id}::uuid,
            donate_url = 'https://example.test/fixture-donate',
            volunteer_url = 'https://example.test/fixture-volunteer',
            pending_links = jsonb_build_object('website', null, 'donate_url', null, 'volunteer_url', null, 'requested_at', ${at}::text),
            photo_pending_key = ${`people/${newId()}/${newId()}/320.jpg`}
          where slug = 'fixture-holder-002'`,
    );
    const ownerColumns = sql`select claimed_by, donate_url, volunteer_url, pending_links, photo_pending_key
      from people where slug = 'fixture-holder-002'`;
    const ownedBefore = await query(ownerColumns);

    const { result } = await loadFixture(db, input(1, files), { now: LATER });
    expect(result.status).toBe('loaded');
    expect((await office(officeSlug(1))).title).toBe('Fixture Corrected Title');
    const [person] = await query<{ website: string }>(
      sql`select website from people where slug = 'fixture-holder-001'`,
    );
    expect(person?.website).toBe('https://example.test/fixture-own-site');
    expect(await query(ownerColumns)).toEqual(ownedBefore);
    expect((ownedBefore[0] as { claimed_by: string }).claimed_by).toBe(owner.id);
  });

  it('a merged person writes to its survivor', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const keyOf = (slug: string): string => {
      const found = rowsOf(files, 'people').find((row) => row.slug === slug);
      return String(found?.source_key);
    };
    const keyA = keyOf('fixture-holder-002');
    const keyB = keyOf('fixture-holder-001');
    const idA = civicId('people', keyA);
    const idB = civicId('people', keyB);
    await db.execute(
      sql`update people set merged_into = ${idA}::uuid, retired_at = ${NOW.toISOString()}::timestamptz where id = ${idB}::uuid`,
    );
    const [bBefore] = await query(sql`select * from people where id = ${idB}::uuid`);

    const second = structuredClone(files);
    second.people = rowsOf(second, 'people').filter((row) => row.source_key !== keyA);
    second.person_aliases = rowsOf(second, 'person_aliases').filter(
      (row) => row.person_key !== keyA,
    );
    second.officeholders = rowsOf(second, 'officeholders').filter((row) => row.person_key !== keyA);
    const { result } = await loadFixture(db, input(1, second), { now: LATER });
    expect(result.status).toBe('loaded');

    const [a] = await query<{
      name: string;
      slug: string;
      source_key: string;
      retired_at: Date | null;
    }>(sql`select name, slug, source_key, retired_at from people where id = ${idA}::uuid`);
    expect(a).toEqual({
      name: 'Fixture Holder 001',
      slug: 'fixture-holder-002',
      source_key: keyA,
      retired_at: null,
    });
    expect(await query(sql`select * from people where id = ${idB}::uuid`)).toEqual([bBefore]);
    const holders = await query<{ person_id: string }>(
      sql`select h.person_id from officeholders h join offices o on o.id = h.office_id where o.slug = ${officeSlug(1)}`,
    );
    expect(holders.map((row) => row.person_id)).toEqual([idA]);
  });

  it('changed offices are marked', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    await db.execute(
      sql`update offices set title = 'Fixture Corrected Title',
            overrides = jsonb_build_object('title', jsonb_build_object('value', 'Fixture Corrected Title',
              'suppressed', false, 'by', ${newId()}::text, 'role', 'admin', 'at', ${NOW.toISOString()}::text))
          where slug = ${officeSlug(2)}`,
    );
    const second = structuredClone(files);
    const retitled = rowsOf(second, 'offices').find((row) => row.source_key === officeSlug(1));
    if (retitled === undefined) {
      throw new Error('No office 1.');
    }
    retitled.title = 'Fixture Renamed Seat';
    const election = rowsOf(second, 'elections').find((row) => row.office_key === officeSlug(3));
    const track = rowsOf(second, 'filing_tracks').find(
      (row) => row.election_key === election?.source_key,
    );
    if (track === undefined) {
      throw new Error('No track of office 3.');
    }
    track.closes_on = shiftDay(track.closes_on, -3);
    const { result } = await loadFixture(db, input(1, second), { now: LATER });
    expect(result.status).toBe('loaded');

    const one = await office(officeSlug(1));
    expect(one.changed_at).toBe(LATER.toISOString());
    expect(one.updated_at).toBe(LATER.toISOString());
    expect((await office(officeSlug(2))).changed_at).toBe(NOW.toISOString());
    const three = await office(officeSlug(3));
    expect(three.changed_at).toBe(LATER.toISOString());
    expect(three.updated_at).toBe(LATER.toISOString());
    const four = await office(officeSlug(4));
    expect(four.changed_at).toBe(NOW.toISOString());
    expect(four.updated_at).toBe(NOW.toISOString());
  });

  it('headline deadline follows the tracks', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const second = structuredClone(files);
    const track = rowsOf(second, 'filing_tracks')[0];
    if (track === undefined) {
      throw new Error('No track.');
    }
    const moved = shiftDay(track.closes_on, -5);
    track.closes_on = moved;
    const { result } = await loadFixture(db, input(1, second), { now: LATER });
    expect(result.status).toBe('loaded');
    const [election] = await query<{ filing_deadline: string; deadline_basis: string }>(
      sql`select filing_deadline::text, deadline_basis from elections where source_key = ${String(track.election_key)}`,
    );
    expect(election).toEqual({ filing_deadline: moved, deadline_basis: 'computed' });
  });

  it('search follows the title', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const second = structuredClone(files);
    const renamed = rowsOf(second, 'offices')[0];
    if (renamed === undefined) {
      throw new Error('No office.');
    }
    renamed.title = 'Fixture Lighthouse Keeper';
    await loadFixture(db, input(1, second), { now: LATER });
    const found = await query<{ slug: string }>(
      sql`select slug from offices where search @@ to_tsquery('english', 'lighthouse')`,
    );
    expect(found.map((row) => row.slug)).toEqual([renamed.slug]);
    expect(await missingWords()).toEqual([]);
    // A misspelled word of the new title finds the office.
    const [near] = await nameOffices(db, 'lighthuose');
    const [office] = await query<{ id: string }>(
      sql`select id from offices where slug = ${String(renamed.slug)}`,
    );
    expect(near?.officeId).toBe(office?.id);
  });

  it('leaves the first offices of a power live when every office has a new id', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const visitor = { keptPowerIds: ['zoning-land-use'], viewerId: null };
    const before = await powerOffices(db, visitor);
    expect(before).toHaveLength(20);
    const renewed = JSON.parse(
      JSON.stringify(files).replaceAll(/(seat|holder)-(?=\d{3})/g, '$1-new-'),
    ) as typeof files;
    await loadFixture(db, input(1, renewed), { now: LATER });
    const after = await powerOffices(db, visitor);
    expect(after).toHaveLength(20);
    expect(after.filter((id) => before.includes(id))).toEqual([]);
    // The kept rows are the new offices' own, so nothing is left for the scoring to add or drop.
    expect(await refreshOfficePowerTops(db)).toBe(0);
  });

  it('rewrites the first offices of a power, and the words, only for a change they are made of', async () => {
    const db = getTestDb();
    const slug = officeSlug(1);
    let minute = 0;
    /** Loads the edition; the offices whose words it wrote again, and whether it rewrote the first offices. */
    const load = async (files: FixtureRows) => {
      // A row of a state without offices, which the next rewrite drops.
      await db.execute(
        sql`insert into office_power_tops (scope, power_id, office_id, relevance, level)
            select 'QQ', power_id, office_id, relevance, 'local' from office_powers limit 1
            on conflict do nothing`,
      );
      const logs = captureLogs();
      logs.clear();
      const { result, bundleId } = await loadFixture(db, input(minute, files), {
        now: new Date(NOW.getTime() + minute * 60_000),
        log: createLogger({ service: 'worker', level: 'info', sink: logs.sink }),
      });
      minute += 1;
      expect(result.status).toBe('loaded');
      const left = await query(sql`select from office_power_tops where scope = 'QQ'`);
      const [changes] = await query<{ n: number }>(
        sql`select count(*)::int as n from bundle_changes
            where bundle_id = ${bundleId}::uuid and table_name in ('offices', 'office_powers')
              and op = 'update'`,
      );
      return {
        updated: changes?.n,
        words: logs.lines.map((line) => line.parsed).find((line) => line.step === 'search_started')
          ?.targets,
        tops: left.length === 0,
      };
    };
    const files = zzBundle({ today: TODAY });
    const checked = (at: string) => ({
      source_url: 'https://example.test/fixture-proof',
      quote: 'Fixture proof quote',
      confidence: 'high',
      checked_at: at,
    });
    const check = (at: string): void => {
      for (const office of rowsOf(files, 'offices')) {
        Object.assign(office, {
          filing_fee_cents: 2500,
          field_meta: { filing_fee_cents: checked(at) },
        });
      }
      for (const power of rowsOf(files, 'office_powers')) {
        power.checked_at = at;
      }
    };
    check('2027-01-01T00:00:00.000Z');
    await load(files);

    // Checked again within the lag, no row is written; past it, all are, for the check alone.
    check('2027-01-01T01:00:00.000Z');
    expect(await load(files)).toEqual({ updated: 0, words: 0, tops: false });
    check('2027-01-14T00:00:00.000Z');
    expect(await load(files)).toEqual({ updated: 40, words: 0, tops: false });

    const office = only(rowsOf(files, 'offices').filter((row) => row.source_key === slug));
    const power = only(rowsOf(files, 'office_powers').filter((row) => row.office_key === slug));
    office.filing_fee_cents = 3000;
    power.quote = 'Fixture quote of a power';
    expect(await load(files)).toEqual({ updated: 2, words: 0, tops: false });
    office.title = 'Fixture Lighthouse Keeper';
    expect(await load(files)).toEqual({ updated: 1, words: 1, tops: false });
    expect(await missingWords()).toEqual([]);

    power.relevance = 1;
    expect(await load(files)).toEqual({ updated: 1, words: 0, tops: true });
    expect(await refreshOfficePowerTops(db)).toBe(0);
    office.office_type_id = 'state-senate';
    expect(await load(files)).toEqual({ updated: 1, words: 1, tops: true });
    expect(await refreshOfficePowerTops(db)).toBe(0);
    // An office that is gone, and one that is back.
    expect(await load(withoutCityOffice({ ...files, office_pay_years: [] }))).toMatchObject({
      tops: true,
    });
    expect(await refreshOfficePowerTops(db)).toBe(0);
    expect(await load(files)).toMatchObject({ tops: true });
    expect(await refreshOfficePowerTops(db)).toBe(0);
  });

  it('districts gone stale', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const near = await insertUser(db);
    const far = await insertUser(db);
    await setUserDistricts(db, near.id, [civicId('districts', ALDER_DISTRICT)]);
    await setUserDistricts(db, far.id, [civicId('districts', BIRCH_DISTRICT)]);

    const geometry = zzGeometry({ version: fixtureVersion('2027-01-10T00:00:00Z', 'geometry') });
    const moved = squareWkbHex(-41, 29.5, -40, 31.5);
    const hash = sha256Hex(moved);
    const row = geometry.states.ZZ?.find((candidate) => candidate.source_key === ALDER_DISTRICT);
    if (row === undefined) {
      throw new Error('No alder row.');
    }
    Object.assign(row, { lookup_wkb: moved, display_wkb: moved, geom_hash: hash });
    const second = structuredClone(files);
    const district = rowsOf(second, 'districts').find(
      (candidate) => candidate.source_key === ALDER_DISTRICT,
    );
    if (district === undefined) {
      throw new Error('No alder district.');
    }
    district.geom_hash = hash;
    const { result } = await loadFixture(
      db,
      { version: version(1), files: second, geometry },
      { now: LATER },
    );
    expect(result.status).toBe('loaded');
    const stale = await query<{
      id: string;
      districts_stale_at: string | null;
      feed_revision: number;
    }>(
      sql`select id, ${iso('districts_stale_at')} as districts_stale_at, feed_revision from users
          where id in (${near.id}::uuid, ${far.id}::uuid)`,
    );
    const byId = new Map(stale.map((user) => [user.id, user.districts_stale_at]));
    expect(byId.get(near.id)).toBe(LATER.toISOString());
    expect(byId.get(far.id)).toBeNull();
    // The stored feed of the one whose districts moved is not served again.
    expect(new Map(stale.map((user) => [user.id, user.feed_revision]))).toEqual(
      new Map([
        [near.id, 1],
        [far.id, 0],
      ]),
    );
    const [stored] = await query<{ geom_hash: string }>(
      sql`select geom_hash from districts where source_key = ${ALDER_DISTRICT}`,
    );
    expect(stored?.geom_hash).toBe(hash);
  });

  it('assets are copied', async () => {
    const db = getTestDb();
    const photo = await zzPhotoJpeg();
    const sha = sha256(photo);
    const key = `civic/photos/${sha}.jpg`;
    const files = zzBundle({ today: TODAY, photoSha: sha });
    const first: FixtureBundleInput = {
      ...input(0, files),
      assets: [{ kind: 'photo', bytes: photo }],
    };
    const { result } = await loadFixture(db, first, { now: NOW });
    expect(result.status).toBe('loaded');

    const stored = await getTestObject('media', key);
    if (stored === null) {
      throw new Error('The photo was not copied.');
    }
    const meta = await sharp(stored).metadata();
    expect(meta.format).toBe('jpeg');
    expect([meta.width, meta.height]).toEqual([320, 400]);
    expect(meta.exif).toBeUndefined();
    const person = sql`select photo_key, photo_width, photo_height, photo_credit, photo_license, photo_source_url
      from people where slug = 'fixture-holder-001'`;
    expect(await query(person)).toEqual([
      {
        photo_key: key,
        photo_width: 320,
        photo_height: 400,
        photo_credit: 'Fixture photo',
        photo_license: 'CC0-1.0',
        photo_source_url: 'https://example.test/fixture-photo',
      },
    ]);

    // A different image under the same key: a second load must neither read nor write it.
    const other = new Uint8Array(
      await sharp({
        create: { width: 10, height: 10, channels: 3, background: { r: 1, g: 2, b: 3 } },
      })
        .jpeg()
        .toBuffer(),
    );
    await putTestObject('media', key, other, 'image/jpeg');
    const { client, bucket } = await getTestBucket('media');
    const head = async () =>
      (await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))).LastModified;
    const modified = await head();
    const again = await loadFixture(
      db,
      { ...input(1, files), assets: [{ kind: 'photo', bytes: photo }] },
      { now: LATER },
    );
    expect(again.result.status).toBe('loaded');
    expect(await head()).toEqual(modified);
    expect(await getTestObject('media', key)).toEqual(other);
    expect(await query(person)).toEqual([
      expect.objectContaining({ photo_key: key, photo_width: 320, photo_height: 400 }),
    ]);
  });

  it('a share-alike and a released photo load with their licence', async () => {
    const db = getTestDb();
    const photo = await zzPhotoJpeg();
    const assets: FixtureBundleInput['assets'] = [{ kind: 'photo', bytes: photo }];
    for (const [index, license] of ['CC-BY-SA-4.0', 'LicenseRef-Released'].entries()) {
      const files = zzBundle({ today: TODAY, photoSha: sha256(photo) });
      const [person] = rowsOf(files, 'people');
      Object.assign(person?.photo as Record<string, unknown>, { license });
      const { result } = await loadFixture(db, { ...input(index, files), assets }, { now: NOW });
      expect(result.status, license).toBe('loaded');
      expect(
        await query(sql`select photo_license from people where slug = 'fixture-holder-001'`),
      ).toEqual([{ photo_license: license }]);
    }
  });

  it('a failure inside the upsert changes nothing', async () => {
    const db = getTestDb();
    const before = await snapshotCivic(db);
    const fixture = input(0);
    const { manifestKey } = await writeFixtureBundle(fixture);
    const bundleId = await db.transaction((tx) =>
      insertLoadingBundle(tx, { version: fixture.version, kind: 'full' }),
    );
    if (bundleId === null) {
      throw new Error('No bundle row.');
    }
    await db.execute(
      sql`create function fixture_raise() returns trigger language plpgsql as $$ begin raise exception 'fixture failure'; end $$`,
    );
    await db.execute(
      sql`create trigger fixture_raise before insert on people for each row execute function fixture_raise()`,
    );
    try {
      await expect(
        loadBundle(db, bucketReader(testDataBucketClient(), manifestKey), 'manifest.json', {
          bundleId,
          approved: false,
          now: NOW,
          enqueue: () => Promise.reject(new Error('No job is enqueued before the upsert commits.')),
          media: createMediaAssetWriter(testMediaStore()),
        }),
      ).rejects.toThrow();
    } finally {
      await db.execute(sql`drop trigger fixture_raise on people`);
      await db.execute(sql`drop function fixture_raise()`);
    }
    expect(await snapshotCivic(db)).toEqual(before);
    expect(await count('bundle_changes')).toBe(0);
    const [bundle] = await query<{ status: string }>(
      sql`select status from data_bundles where id = ${bundleId}::uuid`,
    );
    expect(bundle?.status).toBe('loading');
  });

  it('geometry follows the hash', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const partsOf = async () =>
      query<{ source_key: string; ids: string; geom_hash: string }>(
        sql`select d.source_key, d.geom_hash, coalesce(string_agg(p.id::text, ',' order by p.id), '') as ids
            from districts d left join district_parts p on p.district_id = d.id
            group by d.source_key, d.geom_hash order by d.source_key`,
      );
    const first = await partsOf();

    // The same geometry version stages nothing and touches no district.
    await loadFixture(db, input(1, files), { now: LATER });
    expect(await partsOf()).toEqual(first);

    // A new version in which the Birch square becomes a 600-point ring.
    const ring: [number, number][] = Array.from({ length: 600 }, (_, index) => {
      const angle = (2 * Math.PI * index) / 600;
      return [-39.5 + 0.4 * Math.cos(angle), 30 + 0.4 * Math.sin(angle)];
    });
    const wkb = ringWkbHex(ring);
    const hash = sha256Hex(wkb);
    const geometry = zzGeometry({ version: fixtureVersion('2027-01-10T00:00:00Z', 'geometry') });
    const row = geometry.states.ZZ?.find((candidate) => candidate.source_key === BIRCH_DISTRICT);
    if (row === undefined) {
      throw new Error('No birch row.');
    }
    Object.assign(row, { lookup_wkb: wkb, display_wkb: wkb, geom_hash: hash });
    geometry.zip = [
      { source_key: zctaKey('99001'), zip: '99001', state: 'ZZ', lng: -40.6, lat: 30.1 },
    ];
    const third = structuredClone(files);
    const district = rowsOf(third, 'districts').find(
      (candidate) => candidate.source_key === BIRCH_DISTRICT,
    );
    if (district === undefined) {
      throw new Error('No birch district.');
    }
    district.geom_hash = hash;
    const { result } = await loadFixture(
      db,
      { version: version(2), files: third, geometry },
      { now: LATER },
    );
    expect(result.status).toBe('loaded');

    const after = await partsOf();
    for (const before of first) {
      const now = after.find((candidate) => candidate.source_key === before.source_key);
      if (before.source_key === BIRCH_DISTRICT) {
        expect(now?.geom_hash).toBe(hash);
        expect(now?.ids).not.toBe(before.ids);
        expect(now?.ids.split(',').length).toBeGreaterThan(1);
      } else {
        expect(now).toEqual(before);
      }
    }
    const birchId = civicId('districts', BIRCH_DISTRICT);
    const [vertices] = await query<{ n: number }>(
      sql`select max(st_npoints(geom))::int as n from district_parts where district_id = ${birchId}::uuid`,
    );
    expect(vertices?.n).toBeLessThanOrEqual(129);
    const display = await query<{ srid: number; points: number }>(
      sql`select st_srid(geom) as srid, st_npoints(geom) as points from district_display
          where district_id = ${birchId}::uuid and zoom_band = 3`,
    );
    expect(display).toEqual([{ srid: 3857, points: 601 }]);
    const [zip] = await query<{ lng: number; lat: number }>(
      sql`select st_x(point) as lng, st_y(point) as lat from zip_centroids where zip = '99001'`,
    );
    expect(zip).toEqual({ lng: -40.6, lat: 30.1 });
    expect(await count('zip_centroids')).toBe(1);
  });

  it('approval skips the holds', async () => {
    const db = getTestDb();
    const entry = HOLD_FAULTS.find((candidate) => candidate.label === 'offices-over');
    if (entry === undefined) {
      throw new Error('No offices-over entry.');
    }
    const files = entry.first(TODAY);
    await loadFixture(db, input(0, files), { now: NOW });
    const changed = entry.build(input(1, files), files);
    const held = await loadFixture(db, changed, { now: LATER });
    expect(held.result.status).toBe('held');
    const approved = await loadFixture(db, entry.build(input(2, files), files), {
      now: LATER,
      approved: true,
    });
    expect(approved.result.status).toBe('loaded');
    expect(approved.result.stats.holds).toEqual([]);
  });

  it('stats', async () => {
    const db = getTestDb();
    const fixture = input(0);
    const { bundleId, result } = await loadFixture(db, fixture, { now: NOW });
    const [row] = await query<{ stats: unknown }>(
      sql`select stats from data_bundles where id = ${bundleId}::uuid`,
    );
    const stats = BundleStatsSchema.parse(row?.stats);
    expect(stats).toEqual(result.stats);
    expect(Object.keys(stats.datasets['census-gus'] ?? {}).sort()).toEqual([
      'downloaded_on',
      'edition',
    ]);
    expect(typeof stats.schema_version).toBe('number');
    expect(stats.geometry_version).toBe(fixture.geometry?.version);
    expect(stats.notices).toEqual({ deadline_changed: 0, new_candidacies: 0 });
    expect(stats.gates.every((gate) => gate.passed)).toBe(true);
    expect(stats.holds).toEqual([]);
  });

  it('an asset whose path names another hash than its own rejects at the assets gate', async () => {
    const db = getTestDb();
    const photo = await zzPhotoJpeg();
    const sha = sha256(photo);
    const named = 'b'.repeat(64);
    const path = `assets/photos/${named}.jpg`;
    await putTestObject('data', path, photo, 'image/jpeg');
    const fixture: FixtureBundleInput = {
      ...input(0, zzBundle({ today: TODAY, photoSha: named })),
      manifest: {
        assets: [
          {
            path: `../../${path}`,
            sha256: sha,
            kind: 'photo',
            bytes: photo.length,
            content_type: 'image/jpeg',
          },
        ],
      },
    };
    const before = await snapshotCivic(db);
    const { result } = await loadFixture(db, fixture, { now: NOW });
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([
      { name: 'assets', passed: false, detail: `photo ${sha}` },
    ]);
    expect(await snapshotCivic(db)).toEqual(before);
  });

  it('a failed asset copy rejects at the assets gate', async () => {
    const db = getTestDb();
    const photo = await zzPhotoJpeg();
    const sha = sha256(photo);
    const fixture: FixtureBundleInput = {
      ...input(0, zzBundle({ today: TODAY, photoSha: sha })),
      assets: [{ kind: 'photo', bytes: photo }],
    };
    const before = await snapshotCivic(db);
    const { manifestKey } = await writeFixtureBundle(fixture);
    const bundleId = await db.transaction((tx) =>
      insertLoadingBundle(tx, { version: fixture.version, kind: 'full' }),
    );
    if (bundleId === null) {
      throw new Error('No bundle row.');
    }
    const store = testMediaStore();
    const result = await loadBundle(
      db,
      bucketReader(testDataBucketClient(), manifestKey),
      'manifest.json',
      {
        bundleId,
        approved: false,
        now: NOW,
        enqueue: () => Promise.reject(new Error('No job is enqueued for a rejected bundle.')),
        media: createMediaAssetWriter({
          ...store,
          put: () => Promise.reject(new Error('fixture store failure')),
        }),
      },
    );
    expect(result.status).toBe('rejected');
    const failed = result.stats.gates.filter((gate) => !gate.passed);
    expect(failed).toEqual([{ name: 'assets', passed: false, detail: `photo ${sha}` }]);
    expect(result.stats.gates.filter((gate) => gate.name === 'assets')).toHaveLength(1);
    const [row] = await query<{ status: string; stats: unknown }>(
      sql`select status, stats from data_bundles where id = ${bundleId}::uuid`,
    );
    expect(row?.status).toBe('rejected');
    expect(BundleStatsSchema.parse(row?.stats)).toEqual(result.stats);
    expect(await snapshotCivic(db)).toEqual(before);
    const [staged] = await query<{ n: number }>(
      sql`select (select count(*) from staging.bundle_rows)::int + (select count(*) from staging.district_geometry)::int as n`,
    );
    expect(staged?.n).toBe(0);
  });

  it('inserts the loading row once per version and records a job-level rejection', async () => {
    const db = getTestDb();
    const version = fixtureVersion('2027-01-15T07:00:00Z', 'full');
    const first = await db.transaction((tx) => insertLoadingBundle(tx, { version, kind: 'full' }));
    expect(first).not.toBeNull();
    expect(
      await db.transaction((tx) => insertLoadingBundle(tx, { version, kind: 'full' })),
    ).toBeNull();
    if (first === null) {
      throw new Error('No bundle row.');
    }
    await markBundleRejected(db, first, 'superseded', null);
    await markBundleRejected(db, first, 'load_error', 'Error');
    const [row] = await query<{ status: string; stats: unknown }>(
      sql`select status, stats from data_bundles where id = ${first}::uuid`,
    );
    expect(row?.status).toBe('rejected');
    const stats = BundleStatsSchema.parse(row?.stats);
    expect(stats.gates).toEqual([
      { name: 'superseded', passed: false, detail: null },
      { name: 'load_error', passed: false, detail: 'Error' },
    ]);
    expect(stats.counts).toEqual({});
  });
});

// Revision 1: results, phrases, synonyms and display bands 0 to 2.

const THIRD = new Date('2027-01-17T06:00:00Z');

type PowerState = { id: string; phrases: string[]; search: string | null };

/** The powers rows as they stand; powers is a reference table the harness keeps between tests. */
async function powerState(): Promise<PowerState[]> {
  return query<PowerState>(sql`select id, phrases, search::text as search from powers order by id`);
}

async function restorePowers(rows: readonly PowerState[]): Promise<void> {
  await getTestDb().execute(
    sql`update powers p set phrases = s.phrases, search = s.search::tsvector
        from (select * from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
              as x(id text, phrases text[], search text)) s
        where p.id = s.id`,
  );
}

function gateFault(label: string) {
  const found = GATE_FAULTS.find((candidate) => candidate.label === label);
  if (found === undefined) {
    throw new Error(`No fault ${label}.`);
  }
  return found;
}

function failedGates(stats: { gates: readonly { name: string; passed: boolean }[] }): string[] {
  return stats.gates.filter((gate) => !gate.passed).map((gate) => gate.name);
}

async function resultRow(sourceKey: string) {
  return only(
    await query<{
      id: string;
      office_id: string;
      election_id: string | null;
      winner_votes: number;
    }>(
      sql`select id, office_id, election_id, winner_votes from results where source_key = ${sourceKey}`,
    ),
  );
}

async function bandsOf(sourceKey: string): Promise<number[]> {
  const rows = await query<{ zoom_band: number }>(
    sql`select dd.zoom_band from district_display dd join districts d on d.id = dd.district_id
        where d.source_key = ${sourceKey} order by 1`,
  );
  return rows.map((row) => row.zoom_band);
}

async function bandTimes(sourceKey: string): Promise<Record<number, string>> {
  const rows = await query<{ zoom_band: number; created_at: string }>(
    sql`select dd.zoom_band, to_char(dd.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') as created_at
        from district_display dd
        join districts d on d.id = dd.district_id
        where d.source_key = ${sourceKey} order by 1`,
  );
  return Object.fromEntries(rows.map((row) => [row.zoom_band, row.created_at]));
}

describe('loadBundle at schema revision 1', () => {
  let powersBefore: PowerState[] = [];

  beforeEach(async () => {
    powersBefore = await powerState();
  });

  afterEach(async () => {
    await restorePowers(powersBefore);
  });

  it('results and lean', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY, results: 1 });
    const results = rowsOf(files, 'results');
    const first = results[0];
    const second = results[1];
    const election = rowsOf(files, 'elections').find(
      (row) => row.office_key === officeSlug(1) && row.kind === 'general',
    );
    if (first === undefined || second === undefined || election === undefined) {
      throw new Error('No fixture result or election.');
    }
    first.election_key = election.source_key;
    const alder = rowsOf(files, 'districts').find((row) => row.source_key === ALDER_DISTRICT);
    if (alder === undefined) {
      throw new Error('No alder district.');
    }
    const leanMeta = {
      source_url: 'https://example.test/fixture-lean',
      quote: null,
      confidence: 'low',
      checked_at: '2027-01-01T00:00:00.000Z',
    };
    Object.assign(alder, {
      lean: 12.5,
      lean_basis: 'precinct_2020_county_swing',
      field_meta: { lean: leanMeta },
    });
    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('loaded');

    const withElection = await resultRow(String(first.source_key));
    expect(withElection.office_id).toBe(civicId('offices', officeSlug(1)));
    expect(withElection.election_id).toBe(civicId('elections', String(election.source_key)));
    const without = await resultRow(String(second.source_key));
    expect(without.office_id).toBe(civicId('offices', officeSlug(2)));
    expect(without.election_id).toBeNull();
    expect(await count('results')).toBe(20);

    const [district] = await query<{ lean: string; lean_basis: string; meta: unknown }>(
      sql`select lean::text as lean, lean_basis, field_meta -> 'lean' as meta
          from districts where source_key = ${ALDER_DISTRICT}`,
    );
    expect(district).toEqual({
      lean: '12.5',
      lean_basis: 'precinct_2020_county_swing',
      meta: leanMeta,
    });
  });

  it('the first day of a winner is loaded, changed alone and restored by a revert', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY, results: 1 });
    // The rows of an earlier revision, which name neither value.
    await loadFixture(db, input(0, files), { now: NOW });
    const key = String(rowsOf(files, 'results')[0]?.source_key);
    const read = () =>
      query<{ on: string | null; basis: string | null }>(
        sql`select takes_office_on::text as on, takes_office_basis as basis
            from results where source_key = ${key}`,
      );
    expect(await read()).toEqual([{ on: null, basis: null }]);
    const next = structuredClone(files);
    const row = rowsOf(next, 'results')[0];
    Object.assign(row ?? {}, {
      takes_office_on: '2027-01-05',
      takes_office_basis: 'cited_term_start',
    });
    const second = await loadFixture(db, input(1, next), { now: LATER });
    expect(second.result.status).toBe('loaded');
    expect(await read()).toEqual([{ on: '2027-01-05', basis: 'cited_term_start' }]);
    const changes = (await changesOf(second.bundleId)).filter((c) => c.table_name === 'results');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      op: 'update',
      before: { takes_office_on: null, takes_office_basis: null },
    });
    await revertBundle(db, second.bundleId, THIRD);
    expect(await read()).toEqual([{ on: null, basis: null }]);
  });

  it('results are never removed by a load', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY, results: 1 });
    await loadFixture(db, input(0, files), { now: NOW });
    const dropped = rowsOf(files, 'results')[0];
    if (dropped === undefined) {
      throw new Error('No fixture result.');
    }
    const fewer = structuredClone(files);
    fewer.results = rowsOf(files, 'results').slice(1);
    const { bundleId, result } = await loadFixture(db, input(1, fewer), { now: LATER });
    expect(result.status).toBe('loaded');
    expect(await count('results')).toBe(20);
    expect((await resultRow(String(dropped.source_key))).winner_votes).toBe(dropped.winner_votes);
    expect((await changesOf(bundleId)).filter((c) => c.table_name === 'results')).toEqual([]);
  });

  it('a new result marks its office changed', async () => {
    const db = getTestDb();
    const plain = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, plain), { now: NOW });
    const one = structuredClone(plain);
    one.results = rowsOf(zzBundle({ today: TODAY, results: 1 }), 'results').filter(
      (row) => row.office_key === officeSlug(1),
    );
    const second = await loadFixture(db, input(1, one), { now: LATER });
    expect(second.result.status).toBe('loaded');
    expect((await office(officeSlug(1))).changed_at).toBe(LATER.toISOString());
    expect((await office(officeSlug(2))).changed_at).toBe(NOW.toISOString());

    // The same result again: its values did not change, so changed_at stays.
    const third = await loadFixture(db, input(2, one), { now: THIRD });
    expect(third.result.status).toBe('loaded');
    expect((await office(officeSlug(1))).changed_at).toBe(LATER.toISOString());
    expect((await changesOf(third.bundleId)).filter((c) => c.table_name === 'results')).toEqual([]);
  });

  it('power phrases are written and searchable', async () => {
    const db = getTestDb();
    const absent = 'housing-court';
    const [before] = await query<{ phrases: string[] }>(
      sql`select phrases from powers where id = ${absent}`,
    );
    const files = zzBundle({ today: TODAY, powerPhrases: true });
    const { bundleId, result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('loaded');
    for (const row of rowsOf(files, 'power_phrases')) {
      const [stored] = await query<{ phrases: string[]; found: boolean }>(
        sql`select phrases, search @@ plainto_tsquery('english', ${ZZ_PHRASE_WORD}) as found
            from powers where id = ${String(row.power_id)}`,
      );
      expect(stored).toEqual({ phrases: row.phrases, found: true });
    }
    const [kept] = await query<{ phrases: string[]; search: boolean }>(
      sql`select phrases, search is not null as search from powers where id = ${absent}`,
    );
    expect(kept).toEqual({ phrases: before?.phrases, search: true });
    const changes = (await changesOf(bundleId)).filter((c) => c.table_name === 'powers');
    expect(changes.map((c) => c.row_key.id).sort()).toEqual([...ZZ_PHRASE_POWERS].sort());
    for (const change of changes) {
      expect(change.op).toBe('update');
      expect(Object.keys(change.before ?? {})).toEqual(['phrases']);
    }
  });

  it('an unknown power id rejects the bundle', async () => {
    const db = getTestDb();
    const { result } = await loadFixture(db, gateFault('unknown-power-phrases').build(input(0)), {
      now: NOW,
    });
    expect(result.status).toBe('rejected');
    expect(failedGates(result.stats)).toEqual(['reference_ids']);
  });

  it('search synonyms are replaced whole', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY, searchSynonyms: true });
    await loadFixture(db, input(0, files), { now: NOW });
    const next = structuredClone(files);
    next.search_synonyms = [
      {
        source_key: 'fixture light',
        term: 'fixture light',
        expands_to: ['fixture electricity', 'fixture power'],
      },
      {
        source_key: 'fixture rent',
        term: 'fixture rent',
        expands_to: ['fixture housing', 'fixture lease'],
      },
    ];
    const { bundleId, result } = await loadFixture(db, input(1, next), { now: LATER });
    expect(result.status).toBe('loaded');
    expect(
      await query<{ term: string; expands_to: string[] }>(
        sql`select term, expands_to from search_synonyms order by term`,
      ),
    ).toEqual([
      { term: 'fixture light', expands_to: ['fixture electricity', 'fixture power'] },
      { term: 'fixture rent', expands_to: ['fixture housing', 'fixture lease'] },
    ]);
    const changes = (await changesOf(bundleId)).filter((c) => c.table_name === 'search_synonyms');
    expect(changes).toEqual([
      {
        table_name: 'search_synonyms',
        op: 'update',
        row_key: { term: 'fixture rent' },
        before: { expands_to: ['fixture housing'] },
      },
      {
        table_name: 'search_synonyms',
        op: 'delete',
        row_key: { term: 'fixture water' },
        before: { expands_to: ['fixture utility'] },
      },
    ]);
  });

  it('a revert restores results, phrases and synonyms', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY, results: 1, powerPhrases: true, searchSynonyms: true });
    await loadFixture(db, input(0, files), { now: NOW });
    const added = rowsOf(zzBundle({ today: TODAY, results: 2 }), 'results').find(
      (row) =>
        row.office_key === officeSlug(1) &&
        row.source_key !== rowsOf(files, 'results')[0]?.source_key,
    );
    if (added === undefined) {
      throw new Error('No second result.');
    }
    const next = structuredClone(files);
    next.results = [...rowsOf(files, 'results'), added];
    next.power_phrases = rowsOf(files, 'power_phrases').map((row) => ({
      ...row,
      phrases: (row.phrases as string[]).map((phrase) => phrase.replace(ZZ_PHRASE_WORD, 'wombat')),
    }));
    next.search_synonyms = rowsOf(files, 'search_synonyms').slice(0, 2);
    const second = await loadFixture(db, input(1, next), { now: LATER });
    expect(second.result.status).toBe('loaded');
    expect(await count('results')).toBe(21);
    expect(await count('search_synonyms')).toBe(2);

    await revertBundle(db, second.bundleId, THIRD);
    expect(await count('results')).toBe(20);
    expect(
      await query(sql`select 1 from results where source_key = ${String(added.source_key)}`),
    ).toEqual([]);
    const [zoning] = await query<{ phrases: string[]; quokka: boolean; wombat: boolean }>(
      sql`select phrases,
                 search @@ plainto_tsquery('english', ${ZZ_PHRASE_WORD}) as quokka,
                 search @@ plainto_tsquery('english', 'wombat') as wombat
          from powers where id = ${ZZ_PHRASE_POWERS[0]}`,
    );
    expect(zoning).toEqual({
      phrases: rowsOf(files, 'power_phrases')[0]?.phrases,
      quokka: true,
      wombat: false,
    });
    expect(
      await query<{ term: string; expands_to: string[] }>(
        sql`select term, expands_to from search_synonyms order by term`,
      ),
    ).toEqual(ZZ_SYNONYMS.map(({ term, expands_to }) => ({ term, expands_to: [...expands_to] })));
  });

  it('a result with an unknown office key rejects the bundle', async () => {
    const db = getTestDb();
    const { result } = await loadFixture(db, gateFault('result-unknown-office').build(input(0)), {
      now: NOW,
    });
    expect(result.status).toBe('rejected');
    expect(failedGates(result.stats)).toEqual(['references']);
  });

  it('a short results file loads with a warning for its state, and takes no result away', async () => {
    const db = getTestDb();
    // 20 offices with 50 results each: 1,000 live results.
    const files = zzBundle({ today: TODAY, results: 50 });
    expect(rowsOf(files, 'results')).toHaveLength(1000);
    await loadFixture(db, input(0, files), { now: NOW });
    const short = structuredClone(files);
    short.results = rowsOf(files, 'results').slice(0, 949);
    const warned = await loadFixture(db, input(1, short), { now: LATER });
    expect(warned.result.status).toBe('loaded');
    expect(warned.result.stats.gates).toContainEqual({
      name: 'shrink:results',
      passed: true,
      detail: 'warning: ZZ rows 949 of live 1000',
    });
    expect(await count('results')).toBe(1000);
    const fewer = structuredClone(files);
    fewer.results = rowsOf(files, 'results').slice(0, 950);
    const passed = await loadFixture(db, input(2, fewer), { now: LATER });
    expect(passed.result.status).toBe('loaded');
    expect(passed.result.stats.gates).toContainEqual({
      name: 'shrink:results',
      passed: true,
      detail: null,
    });
    expect(await count('results')).toBe(1000);
  });

  it('a few missing results are no warning, and the results of an office that is gone are not missed', async () => {
    const db = getTestDb();
    // 20 offices with 10 results each: 25 of 200 is over 5% and not over 25 rows.
    const files = zzBundle({ today: TODAY, results: 10 });
    await loadFixture(db, input(0, files), { now: NOW });
    const detail = async (minute: number, missing: number) => {
      const fewer = structuredClone(files);
      fewer.results = rowsOf(files, 'results').slice(missing);
      const { result } = await loadFixture(db, input(minute, fewer), { now: LATER });
      expect(result.status).toBe('loaded');
      return result.stats.gates.find((gate) => gate.name === 'shrink:results')?.detail;
    };
    expect(await detail(1, 25)).toBeNull();
    expect(await detail(2, 26)).toBe('warning: ZZ rows 174 of live 200');
    // The offices of the missing results are gone too: nobody expects them.
    await db.execute(
      sql`update offices set retired_at = ${NOW.toISOString()}::timestamptz
          where source_key in (select jsonb_array_elements_text(${JSON.stringify(
            rowsOf(files, 'results')
              .slice(0, 26)
              .map((result) => result.office_key),
          )}::jsonb))`,
    );
    const fewer = structuredClone(files);
    fewer.results = rowsOf(files, 'results').slice(30);
    const { result } = await loadFixture(db, input(3, fewer), { now: LATER });
    expect(result.stats.gates.find((gate) => gate.name === 'shrink:results')?.detail).toBeNull();
  });

  it('a candidate name shaped like an address rejects the bundle', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY, results: 1 });
    const candidates = rowsOf(files, 'results')[0]?.candidates as { name: string }[] | undefined;
    if (candidates?.[0] === undefined) {
      throw new Error('No fixture candidate.');
    }
    candidates[0].name = 'Fixture 12 Main Street';
    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('rejected');
    expect(failedGates(result.stats)).toEqual(['personal_data']);
    expect(result.stats.gates.find((gate) => gate.name === 'personal_data')?.detail).toBe(
      'results:1 candidates.name',
    );
    expect(await count('results')).toBe(0);
  });

  it('a revision 0 bundle leaves results, phrases and synonyms untouched', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY, results: 1, powerPhrases: true, searchSynonyms: true });
    await loadFixture(db, input(0, files), { now: NOW });
    const phrases = await powerState();
    const r0 = zzBundle({ today: TODAY });
    const { bundleId, result } = await loadFixture(
      db,
      { ...input(1, r0), manifest: { schema_revision: 0 } },
      { now: LATER },
    );
    expect(result.status).toBe('loaded');
    expect(await count('results')).toBe(20);
    expect(await count('search_synonyms')).toBe(ZZ_SYNONYMS.length);
    expect(await powerState()).toEqual(phrases);
    const touched = (await changesOf(bundleId)).filter((change) =>
      ['results', 'powers', 'search_synonyms'].includes(change.table_name),
    );
    expect(touched).toEqual([]);
  });

  it("a manifest above the loader's revision is rejected", async () => {
    const db = getTestDb();
    const { result } = await loadFixture(db, gateFault('revision').build(input(0)), { now: NOW });
    expect(result.status).toBe('rejected');
    expect(failedGates(result.stats)).toEqual(['schema_compatible']);
    expect(result.stats.gates[0]?.detail).toBe(
      `schema_revision ${String(LOADER_SCHEMA_REVISION + 1)} above ${String(LOADER_SCHEMA_REVISION)}`,
    );
  });

  it('a bundle of revision 38 and one of 39 load, and only the later says what a budget is', async () => {
    const db = getTestDb();
    const stored = () =>
      db.execute<{ basis: string | null; cents: number }>(
        sql`select budget_basis as basis, budget_cents::float8 as cents from jurisdictions
            where budget_cents is not null`,
        'objects',
      );
    const files = zzBundle({ today: TODAY });
    const unit = rowsOf(files, 'jurisdictions')[0];
    if (unit === undefined) {
      throw new Error('No fixture unit.');
    }
    unit.budget_cents = 0;
    unit.budget_year = 2024;
    const earlier = { ...input(0, files), manifest: { schema_revision: COUNTY_SITE_REVISION } };
    expect((await loadFixture(db, earlier, { now: NOW })).result.status).toBe('loaded');
    expect(await stored()).toEqual([{ basis: null, cents: 0 }]);
    unit.budget_basis = 'census_total_expenditure';
    const later = { ...input(1, files), manifest: { schema_revision: CAMPAIGN_FIGURES_REVISION } };
    const { bundleId, result } = await loadFixture(db, later, { now: LATER });
    expect(result.status).toBe('loaded');
    expect(await stored()).toEqual([{ basis: 'census_total_expenditure', cents: 0 }]);
    await revertBundle(db, bundleId, THIRD);
    expect(await stored()).toEqual([{ basis: null, cents: 0 }]);
  });

  it('display bands 0 to 2 keep shared edges', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY, cd: true });
    const { result } = await loadFixture(
      db,
      { version: version(0), files, geometry: zzGeometry({ cd: true }) },
      { now: NOW },
    );
    expect(result.status).toBe('loaded');
    expect(await bandsOf(ZZ_DISTRICTS.alder)).toEqual([1, 2, 3]);
    expect(await bandsOf(ZZ_DISTRICTS.birch)).toEqual([1, 2, 3]);
    expect(await bandsOf(ZZ_DISTRICTS.cd)).toEqual([0, 1, 2, 3]);
    expect(await bandsOf(ZZ_DISTRICTS.state)).toEqual([1, 2, 3]);
    expect(await bandsOf(ZZ_DISTRICTS.cedar)).toEqual([2, 3]);
    const [edge] = await query<{ meets: boolean; overlap: number; srid: number; valid: boolean }>(
      sql`select st_intersects(a.geom, b.geom) as meets,
                 st_area(st_intersection(a.geom, b.geom)) as overlap,
                 st_srid(a.geom) as srid,
                 st_isvalid(a.geom) and st_isvalid(b.geom) as valid
          from district_display a, district_display b
          where a.zoom_band = 2 and b.zoom_band = 2
            and a.district_id = ${civicId('districts', ZZ_DISTRICTS.alder)}::uuid
            and b.district_id = ${civicId('districts', ZZ_DISTRICTS.birch)}::uuid`,
    );
    expect(edge).toEqual({ meets: true, overlap: 0, srid: 3857, valid: true });
  });

  it('special-level and approximate districts get no band rows', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    const cedar = rowsOf(files, 'districts').find((row) => row.source_key === ZZ_DISTRICTS.cedar);
    if (cedar === undefined) {
      throw new Error('No cedar district.');
    }
    cedar.level = 'special';
    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('loaded');
    expect(await bandsOf(ZZ_DISTRICTS.cedar)).toEqual([]);
    expect(await bandsOf(ZZ_DISTRICTS.water)).toEqual([]);
    const [wrong] = await query<{ n: number }>(
      sql`select count(*)::int as n from district_display dd join districts d on d.id = dd.district_id
          where d.level = 'special' or d.geometry_quality <> 'exact'`,
    );
    expect(wrong?.n).toBe(0);
  });

  it('a change to one district rebuilds its whole partition', async () => {
    const db = getTestDb();
    await loadFixture(
      db,
      { version: version(0), files: zzBundle({ today: TODAY }), geometry: zzGeometry() },
      { now: NOW },
    );
    const alder = await bandTimes(ZZ_DISTRICTS.alder);
    const birch = await bandTimes(ZZ_DISTRICTS.birch);
    const cedar = await bandTimes(ZZ_DISTRICTS.cedar);
    const boxes = { [ZZ_DISTRICTS.birch]: [-40, 29, -39, 30.5] as const };
    const { result } = await loadFixture(
      db,
      {
        version: version(1),
        files: zzBundle({ today: TODAY, boxes }),
        geometry: zzGeometry({
          version: fixtureVersion('2027-01-10T00:00:00Z', 'geometry'),
          boxes,
        }),
      },
      { now: LATER },
    );
    expect(result.status).toBe('loaded');
    const alderAfter = await bandTimes(ZZ_DISTRICTS.alder);
    const birchAfter = await bandTimes(ZZ_DISTRICTS.birch);
    for (const band of [1, 2]) {
      expect(alderAfter[band], `alder band ${String(band)}`).not.toBe(alder[band]);
      expect(birchAfter[band], `birch band ${String(band)}`).not.toBe(birch[band]);
    }
    // Band 3 follows only the changed district; another partition is left alone.
    expect(alderAfter[3]).toBe(alder[3]);
    expect(birchAfter[3]).not.toBe(birch[3]);
    expect(await bandTimes(ZZ_DISTRICTS.cedar)).toEqual(cedar);
  });

  it('a self-intersecting display shape still gets its band rows', async () => {
    const db = getTestDb();
    // A bow tie over the Birch square: its ring crosses itself at (-39.5, 30).
    const wkb = ringWkbHex([
      [-40, 29],
      [-39, 31],
      [-39, 29],
      [-40, 31],
    ]);
    const hash = sha256Hex(wkb);
    const geometry = zzGeometry();
    const row = geometry.states.ZZ?.find((candidate) => candidate.source_key === BIRCH_DISTRICT);
    if (row === undefined) {
      throw new Error('No birch row.');
    }
    Object.assign(row, { lookup_wkb: wkb, display_wkb: wkb, geom_hash: hash });
    const files = zzBundle({ today: TODAY });
    const district = rowsOf(files, 'districts').find(
      (candidate) => candidate.source_key === BIRCH_DISTRICT,
    );
    if (district === undefined) {
      throw new Error('No birch district.');
    }
    district.geom_hash = hash;
    const { result } = await loadFixture(
      db,
      { version: version(0), files, geometry },
      { now: NOW },
    );
    expect(result.status).toBe('loaded');
    expect(await bandsOf(BIRCH_DISTRICT)).toEqual([1, 2, 3]);
    expect(await bandsOf(ALDER_DISTRICT)).toEqual([1, 2, 3]);
    const [valid] = await query<{ n: number }>(
      sql`select count(*)::int as n from district_display
          where zoom_band < 3 and (not st_isvalid(geom) or geometrytype(geom) <> 'MULTIPOLYGON')`,
    );
    expect(valid?.n).toBe(0);
  });

  it('a partition with no band rows gets them on the next load', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadFixture(db, input(0, files), { now: NOW });
    const bands = async () =>
      query<{ zoom_band: number; n: number }>(
        sql`select zoom_band, count(*)::int as n from district_display group by 1 order by 1`,
      );
    const before = await bands();
    expect(before.map((row) => row.zoom_band)).toEqual([1, 2, 3]);
    await db.execute(sql`delete from district_display where zoom_band < 3`);
    // The same geometry version: nothing is staged, and the bands are built again.
    const { result } = await loadFixture(db, input(1, files), { now: LATER });
    expect(result.status).toBe('loaded');
    expect(await bands()).toEqual(before);
  });
});

// Term ends with their proof (O-D, D-944) and retention elections and results (O-E).

const HOLDER_SINCE_PROOF = {
  source_url: 'https://example.test/fixture-holders',
  quote: 'Fixture term start 2023-01-02',
  confidence: 'high',
  checked_at: '2027-01-15T05:00:00.000Z',
  second_source_url: 'https://example.test/fixture-constitution',
};

const HOLDER_TERM_END_PROOF = {
  source_url: 'https://example.test/fixture-holders',
  quote: 'Fixture term end 2027-01-04',
  confidence: 'medium',
  checked_at: '2027-01-15T05:00:00.000Z',
  conflict: [
    {
      value: '2027-01-11',
      source_url: 'https://example.test/fixture-constitution',
      quote: 'Fixture term begins on the second Monday of January',
      checked_at: '2027-01-15T05:00:00.000Z',
    },
  ],
};

/** The ZZ bundle with one retention election and one retention result on the first office, and dated holders. */
function retentionBundle(): FixtureRows {
  const files = zzBundle({ today: TODAY, results: 1 });
  const slug = officeSlug(1);
  rowsOf(files, 'elections').push({
    source_key: electionKey(slug, '2028-11-07', 'retention', null),
    office_key: slug,
    election_date: '2028-11-07',
    kind: 'retention',
    party: null,
    turnout_class: 'presidential_general',
    deadline_conflict: null,
    field_meta: {},
  });
  rowsOf(files, 'results').push({
    source_key: electionKey(slug, '2024-11-05', 'retention', null),
    office_key: slug,
    election_key: null,
    election_date: '2024-11-05',
    kind: 'retention',
    party: null,
    turnout_class: 'presidential_general',
    total_votes: 1000,
    winner_votes: null,
    margin_votes: null,
    contested: null,
    yes_votes: 640,
    no_votes: 360,
    retained: true,
    candidates: null,
    certified: true,
    source_url: 'https://example.test/fixture-results',
    checked_at: `${TODAY}T00:00:00.000Z`,
  });
  for (const holder of rowsOf(files, 'officeholders')) {
    holder.since = '2023-01-02';
    holder.term_end = '2027-01-04';
    holder.field_meta = { since: HOLDER_SINCE_PROOF, term_end: HOLDER_TERM_END_PROOF };
  }
  return files;
}

describe('loadBundle with term ends and retention', () => {
  it('a bundle with a retention election, a retention result and dated officeholders loads', async () => {
    const db = getTestDb();
    const files = retentionBundle();
    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('loaded');
    const slug = officeSlug(1);

    const [election] = await query<{ kind: string; turnout_class: string; election_date: string }>(
      sql`select kind, turnout_class, election_date::text from elections
          where source_key = ${electionKey(slug, '2028-11-07', 'retention', null)}`,
    );
    expect(election).toEqual({
      kind: 'retention',
      turnout_class: 'presidential_general',
      election_date: '2028-11-07',
    });

    const [retention] = await query<Record<string, unknown>>(
      sql`select kind, total_votes, winner_votes, margin_votes, contested, yes_votes, no_votes,
                 retained, candidates, certified
          from results where source_key = ${electionKey(slug, '2024-11-05', 'retention', null)}`,
    );
    expect(retention).toEqual({
      kind: 'retention',
      total_votes: 1000,
      winner_votes: null,
      margin_votes: null,
      contested: null,
      yes_votes: 640,
      no_votes: 360,
      retained: true,
      candidates: null,
      certified: true,
    });
    // A general result keeps the three retention columns null.
    const [general] = await query<{ n: number }>(
      sql`select count(*)::int as n from results
          where kind = 'general' and yes_votes is null and no_votes is null and retained is null`,
    );
    expect(general?.n).toBe(20);

    const holders = await query<{ since: string; term_end: string; field_meta: unknown }>(
      sql`select since::text, term_end::text, field_meta from officeholders order by source_key`,
    );
    expect(holders).toHaveLength(20);
    for (const holder of holders) {
      expect(holder).toEqual({
        since: '2023-01-02',
        term_end: '2027-01-04',
        field_meta: { since: HOLDER_SINCE_PROOF, term_end: HOLDER_TERM_END_PROOF },
      });
    }

    // The same rows again write nothing.
    const again = await loadFixture(db, input(1, files), { now: LATER });
    expect(again.result.status).toBe('loaded');
    expect(await changesOf(again.bundleId)).toEqual([]);
  });

  it('a holder of an earlier revision loads with no term end and empty proof', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    for (const holder of rowsOf(files, 'officeholders')) {
      expect('term_end' in holder).toBe(false);
      expect('field_meta' in holder).toBe(false);
    }
    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('loaded');
    const [row] = await query<{ n: number }>(
      sql`select count(*)::int as n from officeholders where term_end is null and field_meta = '{}'::jsonb`,
    );
    expect(row?.n).toBe(20);
  });

  it('a revert restores a holder whose dates a load filled', async () => {
    const db = getTestDb();
    // The first load has the general results already, so only office 1 changes materially.
    await loadFixture(db, input(0, zzBundle({ today: TODAY, results: 1 })), { now: NOW });
    const { bundleId, result } = await loadFixture(db, input(1, retentionBundle()), {
      now: LATER,
    });
    expect(result.status).toBe('loaded');
    const updates = (await changesOf(bundleId)).filter(
      (change) => change.table_name === 'officeholders',
    );
    expect(updates).toHaveLength(20);
    expect(updates.every((change) => change.op === 'update')).toBe(true);
    expect(updates[0]?.before).toMatchObject({ since: null, term_end: null, field_meta: {} });
    await revertBundle(db, bundleId, THIRD);
    const [row] = await query<{ n: number }>(
      sql`select count(*)::int as n from officeholders
          where since is null and term_end is null and field_meta = '{}'::jsonb`,
    );
    expect(row?.n).toBe(20);
  });
});

// The day a term ended by law (D-1111): fixture rows only; the page and its text are made up.
const TERM_ENDED_PROOF = {
  source_url: 'https://example.test/fixture-charter',
  quote: 'Fixture terms end on the first Monday of January.',
  confidence: 'medium',
  checked_at: '2027-01-15T00:00:00.000Z',
  rule_citation: 'Fixture Charter sec. 1',
};

/** The holder row of office `index` of `files`. */
function holderRow(files: FixtureRows, index: number): Record<string, unknown> {
  return only(rowsOf(files, 'officeholders').filter((row) => row.office_key === officeSlug(index)));
}

/** The ZZ bundle whose first holder's term ended on `day`. */
function termEndedBundle(day: string): FixtureRows {
  const files = zzBundle({ today: TODAY });
  const holder = holderRow(files, 1);
  holder.term_ended_on = day;
  holder.field_meta = { term_ended_on: TERM_ENDED_PROOF };
  return files;
}

describe('loadBundle with ended terms', () => {
  async function endedTerms(): Promise<{ slug: string; day: string; until: string | null }[]> {
    return query(
      sql`select o.slug, h.term_ended_on::text as day, h.until::text as until
          from officeholders h join offices o on o.id = h.office_id
          where h.term_ended_on is not null order by o.slug`,
    );
  }

  it('the day loads with its proof on that holder alone, and the same rows again write nothing', async () => {
    const db = getTestDb();
    const { result } = await loadFixture(db, input(0, termEndedBundle('2027-01-04')), {
      now: NOW,
    });
    expect(result.status).toBe('loaded');
    // The holder is still the current one: until stays null.
    expect(await endedTerms()).toEqual([{ slug: officeSlug(1), day: '2027-01-04', until: null }]);
    const [proof] = await query<{ field_meta: unknown }>(
      sql`select field_meta from officeholders where term_ended_on is not null`,
    );
    expect(proof?.field_meta).toEqual({ term_ended_on: TERM_ENDED_PROOF });
    const again = await loadFixture(db, input(1, termEndedBundle('2027-01-04')), { now: LATER });
    expect(again.result.status).toBe('loaded');
    expect(await changesOf(again.bundleId)).toEqual([]);
  });

  it('an edition without the day clears it, and a revert puts it back', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, termEndedBundle('2027-01-04')), { now: NOW });
    const { bundleId, result } = await loadFixture(db, input(1), { now: LATER });
    expect(result.status).toBe('loaded');
    expect(await endedTerms()).toEqual([]);
    const change = only(await changesOf(bundleId));
    expect(change).toMatchObject({ table_name: 'officeholders', op: 'update' });
    expect(change.before).toMatchObject({ term_ended_on: '2027-01-04' });
    await revertBundle(db, bundleId, THIRD);
    expect(await endedTerms()).toEqual([{ slug: officeSlug(1), day: '2027-01-04', until: null }]);
  });

  it('a bundle of the revision before loads, and loads again over it unchanged', async () => {
    const db = getTestDb();
    const earlier = { ...input(0), manifest: { schema_revision: LOADER_SCHEMA_REVISION - 1 } };
    const { result } = await loadFixture(db, earlier, { now: NOW });
    expect(result.status).toBe('loaded');
    expect(await endedTerms()).toEqual([]);
    const again = await loadFixture(db, input(1), { now: LATER });
    expect(again.result.status).toBe('loaded');
    expect(await changesOf(again.bundleId)).toEqual([]);
  });

  it('a day with no proof rejects the bundle', async () => {
    const db = getTestDb();
    const files = termEndedBundle('2027-01-04');
    holderRow(files, 1).field_meta = {};
    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.find((gate) => gate.name === 'schema_valid')?.passed).toBe(false);
    expect(await count('officeholders')).toBe(0);
  });
});

// A government that ended (D-1111): fixture rows only; the order and its text are made up. Office 1
// belongs to the fixture city, whose place the fixture county of Birch takes.
const ENDED_PROOF = {
  source_url: 'https://example.test/fixture-order',
  quote: 'Fixture Cedar City is dissolved on January 10, 2027.',
  confidence: 'high',
  checked_at: '2027-01-15T00:00:00.000Z',
};
const LAST_CITY_DAY = '2027-01-10';

function placeRow(files: FixtureRows, name: string): Record<string, unknown> {
  return only(rowsOf(files, 'jurisdictions').filter((row) => row.name === name));
}

/** The ZZ bundle whose office 1 is the city's, with a pay year. */
function cityBundle(): FixtureRows {
  const files = zzBundle({ today: TODAY });
  const slug = officeSlug(1);
  const seat = only(rowsOf(files, 'offices').filter((row) => row.source_key === slug));
  seat.jurisdiction_key = placeRow(files, 'Fixture Cedar City').source_key;
  seat.district_key = ZZ_DISTRICTS.cedar;
  files.office_pay_years = [
    {
      source_key: `${slug}|2026|year`,
      office_key: slug,
      year: 2026,
      period: 'year',
      amount_cents: 1_200_000,
      basis: 'statute',
      source_url: 'https://example.test/fixture-ordinance',
      quote: 'Fixture salary of $12,000 a year.',
      checked_at: '2027-01-15T00:00:00.000Z',
    },
  ];
  return files;
}

/** `files` with a pay year of office 2 as well, so that the file's pay years are never empty. */
function withOtherPay(files: FixtureRows): FixtureRows {
  const slug = officeSlug(2);
  const paid = only(rowsOf(files, 'office_pay_years'));
  files.office_pay_years = [
    paid,
    { ...paid, source_key: `${slug}|2026|year`, office_key: slug, amount_cents: 900_000 },
  ];
  return files;
}

/** `files` with the city ended on `day`. */
function cityEnded(files: FixtureRows, day = LAST_CITY_DAY): FixtureRows {
  const city = placeRow(files, 'Fixture Cedar City');
  city.ended_on = day;
  city.successor_key = placeRow(files, 'Fixture Birch County').source_key;
  city.field_meta = {
    ...(city.field_meta as Record<string, unknown>),
    ended_on: ENDED_PROOF,
    successor_key: ENDED_PROOF,
  };
  return files;
}

/** `files` without office 1 and everything of it; its person leaves the file too. */
function withoutCityOffice(files: FixtureRows): FixtureRows {
  const slug = officeSlug(1);
  const elections = new Set(
    rowsOf(files, 'elections')
      .filter((row) => row.office_key === slug)
      .map((row) => row.source_key),
  );
  const person = holderRow(files, 1).person_key;
  files.offices = rowsOf(files, 'offices').filter((row) => row.source_key !== slug);
  files.filing_tracks = rowsOf(files, 'filing_tracks').filter(
    (row) => !elections.has(row.election_key),
  );
  files.people = rowsOf(files, 'people').filter((row) => row.source_key !== person);
  files.person_aliases = rowsOf(files, 'person_aliases').filter((row) => row.person_key !== person);
  for (const name of ['office_powers', 'office_pay_years', 'elections', 'officeholders'] as const) {
    files[name] = rowsOf(files, name).filter((row) => row.office_key !== slug);
  }
  return files;
}

describe('loadBundle with an ended government', () => {
  type Kept = {
    retired: boolean;
    holders: number;
    until: string | null;
    powers: number;
    pay_years: number;
  };

  async function cityOffice(): Promise<Kept> {
    return only(
      await query<Kept>(
        sql`select o.retired_at is not null as retired,
                   (select count(*) from officeholders h where h.office_id = o.id)::int as holders,
                   (select max(h.until)::text from officeholders h where h.office_id = o.id) as until,
                   (select count(*) from office_powers p where p.office_id = o.id)::int as powers,
                   (select count(*) from office_pay_years y where y.office_id = o.id)::int as pay_years
            from offices o where o.slug = ${officeSlug(1)}`,
      ),
    );
  }

  it('its last day and successor load with their proofs', async () => {
    const db = getTestDb();
    const { result } = await loadFixture(db, input(0, cityEnded(cityBundle())), { now: NOW });
    expect(result.status).toBe('loaded');
    const places = await query<Record<string, unknown>>(
      sql`select j.name, j.ended_on::text as ended_on, n.name as successor,
                 j.field_meta -> 'ended_on' as proof
          from jurisdictions j left join jurisdictions n on n.id = j.successor_id
          where j.ended_on is not null or j.successor_id is not null`,
    );
    expect(places).toEqual([
      {
        name: 'Fixture Cedar City',
        ended_on: LAST_CITY_DAY,
        successor: 'Fixture Birch County',
        proof: ENDED_PROOF,
      },
    ]);
  });

  it('an office that leaves the edition with its government keeps its holder, closed, its powers and its pay years', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, withOtherPay(cityBundle())), { now: NOW });
    const live = { retired: false, holders: 1, until: null, powers: 1, pay_years: 1 };
    expect(await cityOffice()).toEqual(live);
    const ended = withoutCityOffice(cityEnded(withOtherPay(cityBundle())));
    const second = await loadFixture(db, input(1, ended), { now: LATER });
    expect(second.result.status).toBe('loaded');
    const closed = { retired: true, holders: 1, until: LAST_CITY_DAY, powers: 1, pay_years: 1 };
    expect(await cityOffice()).toEqual(closed);
    const changes = await changesOf(second.bundleId);
    const holder = only(changes.filter((change) => change.table_name === 'officeholders'));
    expect(holder).toMatchObject({ op: 'update', before: { until: null } });
    expect(
      changes.filter((change) => ['office_powers', 'office_pay_years'].includes(change.table_name)),
    ).toEqual([]);

    // The same edition again changes nothing.
    const again = await loadFixture(db, input(2, ended), { now: LATER });
    expect(again.result.status).toBe('loaded');
    expect(await changesOf(again.bundleId)).toEqual([]);

    await revertBundle(db, second.bundleId, THIRD);
    expect(await cityOffice()).toEqual(live);
  });

  it('an office merely absent from an edition loses its holder, powers and pay years', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, cityBundle()), { now: NOW });
    await loadFixture(db, input(1, withoutCityOffice(cityBundle())), { now: LATER });
    expect(await cityOffice()).toEqual({
      retired: true,
      holders: 0,
      until: null,
      powers: 0,
      pay_years: 0,
    });
  });

  it('an office still in the edition has its holder closed once, and later editions change nothing', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, cityBundle()), { now: NOW });
    const second = await loadFixture(db, input(1, cityEnded(cityBundle())), { now: LATER });
    expect(second.result.status).toBe('loaded');
    expect(await cityOffice()).toMatchObject({ retired: true, until: LAST_CITY_DAY });
    const changed = (await office(officeSlug(1))).changed_at;
    expect(changed).toBe(LATER.toISOString());

    const third = await loadFixture(db, input(2, cityEnded(cityBundle())), { now: THIRD });
    expect(third.result.status).toBe('loaded');
    expect(await changesOf(third.bundleId)).toEqual([]);
    expect((await office(officeSlug(1))).changed_at).toBe(changed);

    // A holder, a power and a pay year the edition stops naming stay as they are.
    const fewer = cityEnded(cityBundle());
    for (const name of ['officeholders', 'office_powers', 'office_pay_years'] as const) {
      fewer[name] = rowsOf(fewer, name).filter((row) => row.office_key !== officeSlug(1));
    }
    const fourth = await loadFixture(db, input(3, fewer), { now: THIRD });
    expect(fourth.result.status).toBe('loaded');
    expect(await changesOf(fourth.bundleId)).toEqual([]);
  });

  it('a government whose last day is still ahead keeps its holder in office', async () => {
    const db = getTestDb();
    const files = cityEnded(cityBundle(), '2027-01-31');
    await loadFixture(db, input(0, files), { now: NOW });
    expect(await cityOffice()).toMatchObject({ holders: 1, until: null });
    // Once the day has come, the same edition closes the holder.
    const after = new Date('2027-02-01T18:00:00Z');
    const { result } = await loadFixture(db, input(1, files), { now: after });
    expect(result.status).toBe('loaded');
    expect(await cityOffice()).toMatchObject({ holders: 1, until: '2027-01-31' });
  });

  it('a holder the file names under another key is not kept twice', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, cityEnded(cityBundle())), { now: NOW });
    const files = cityEnded(cityBundle());
    const holder = holderRow(files, 1);
    holder.since = '2023-01-02';
    holder.source_key = officeholderKey(officeSlug(1), String(holder.person_key), '2023-01-02');
    const { result } = await loadFixture(db, input(1, files), { now: LATER });
    expect(result.status).toBe('loaded');
    expect(await cityOffice()).toMatchObject({ holders: 1, until: LAST_CITY_DAY });
  });

  /** `files` whose office 1 is held by the person of office 2, not by its own holder. */
  function heldByAnother(files: FixtureRows): FixtureRows {
    const holder = holderRow(files, 1);
    holder.person_key = holderRow(files, 2).person_key;
    holder.source_key = officeholderKey(
      officeSlug(1),
      String(holder.person_key),
      typeof holder.since === 'string' ? holder.since : null,
    );
    return files;
  }

  async function cityHolders(): Promise<{ key: string; until: string | null }[]> {
    return query(
      sql`select h.source_key as key, h.until::text as until from officeholders h
          join offices o on o.id = h.office_id where o.slug = ${officeSlug(1)} order by 1`,
    );
  }

  it('an edition that names another holder, power or pay year of an ended government replaces the one on file', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, cityBundle()), { now: NOW });
    const files = heldByAnother(cityEnded(cityBundle()));
    const power = only(
      rowsOf(files, 'office_powers').filter((row) => row.office_key === officeSlug(1)),
    );
    const [other] = await query<{ id: string }>(
      sql`select id from powers where id <> ${String(power.power_id)} order by id limit 1`,
    );
    power.power_id = other?.id;
    power.source_key = `${officeSlug(1)}|${String(other?.id)}`;
    const pay = only(rowsOf(files, 'office_pay_years'));
    pay.year = 2025;
    pay.source_key = `${officeSlug(1)}|2025|year`;

    const { result } = await loadFixture(db, input(1, files), { now: LATER });
    expect(result.status).toBe('loaded');
    expect(await cityHolders()).toEqual([
      { key: holderRow(files, 1).source_key, until: LAST_CITY_DAY },
    ]);
    expect(
      await query(
        sql`select p.power_id, y.year from offices o
            join office_powers p on p.office_id = o.id join office_pay_years y on y.office_id = o.id
            where o.slug = ${officeSlug(1)}`,
      ),
    ).toEqual([{ power_id: other?.id, year: 2025 }]);
    expect((await office(officeSlug(1))).changed_at).toBe(LATER.toISOString());

    // The same edition again finds nothing to change.
    const again = await loadFixture(db, input(2, files), { now: THIRD });
    expect(await changesOf(again.bundleId)).toEqual([]);
    expect((await office(officeSlug(1))).changed_at).toBe(LATER.toISOString());
  });

  it('a holder dropped from beside one the file still names is a material change', async () => {
    const db = getTestDb();
    const alone = heldByAnother(cityEnded(cityBundle()));
    const both = cityEnded(cityBundle());
    rowsOf(both, 'officeholders').push({ ...holderRow(alone, 1) });
    await loadFixture(db, input(0, both), { now: NOW });
    expect(await cityOffice()).toMatchObject({ holders: 2, until: LAST_CITY_DAY });
    await loadFixture(db, input(1, alone), { now: LATER });
    expect(await cityHolders()).toEqual([
      { key: holderRow(alone, 1).source_key, until: LAST_CITY_DAY },
    ]);
    expect((await office(officeSlug(1))).changed_at).toBe(LATER.toISOString());
  });

  it('a suppressed holder row is not a file that names the office', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, cityBundle()), { now: NOW });
    const [before] = await cityHolders();
    const files = heldByAnother(cityEnded(cityBundle()));
    await insertSuppression(db, {
      targetTable: 'officeholders',
      targetKey: String(holderRow(files, 1).source_key),
      field: '*',
    });
    await loadFixture(db, input(1, files), { now: LATER });
    expect(await cityHolders()).toEqual([{ key: before?.key, until: LAST_CITY_DAY }]);
    const again = await loadFixture(db, input(2, files), { now: THIRD });
    expect(await changesOf(again.bundleId)).toEqual([]);
    expect((await office(officeSlug(1))).changed_at).toBe(LATER.toISOString());
  });

  it('a holder closed on the last day follows that day when it moves or is taken back', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, cityBundle()), { now: NOW });
    const untilAfter = async (index: number, files: FixtureRows): Promise<string | null> => {
      const { result } = await loadFixture(db, input(index, files), { now: LATER });
      expect(result.status).toBe('loaded');
      return (await cityOffice()).until;
    };
    const endedOn = (day: string): FixtureRows => withoutCityOffice(cityEnded(cityBundle(), day));
    expect(await untilAfter(1, endedOn(LAST_CITY_DAY))).toBe(LAST_CITY_DAY);
    expect(await untilAfter(2, endedOn('2027-01-05'))).toBe('2027-01-05');
    expect(await untilAfter(3, endedOn(LAST_CITY_DAY))).toBe(LAST_CITY_DAY);
    const withdrawn = await loadFixture(db, input(4, withoutCityOffice(cityBundle())), {
      now: LATER,
    });
    expect((await cityOffice()).until).toBeNull();
    await revertBundle(db, withdrawn.bundleId, THIRD);
    expect(await cityOffice()).toMatchObject({ holders: 1, until: LAST_CITY_DAY });
  });

  // The end of the city's government is taken back, or moved to a day still to come.
  const liveAgain: [string, () => FixtureRows][] = [
    ['is taken back', () => cityBundle()],
    ['moves to a later day', () => cityEnded(cityBundle(), '2027-06-30')],
  ];

  it.each(liveAgain)(
    'an office in no edition loses its holder, powers and pay years once the end of its government %s',
    async (_, files) => {
      const db = getTestDb();
      await loadFixture(db, input(0, cityBundle()), { now: NOW });
      await loadFixture(db, input(1, withoutCityOffice(cityEnded(cityBundle()))), { now: LATER });
      const closed = { retired: true, holders: 1, until: LAST_CITY_DAY, powers: 1, pay_years: 1 };
      expect(await cityOffice()).toEqual(closed);

      // The government is a live one again, so the office is one merely absent from the edition.
      const gone = { retired: true, holders: 0, until: null, powers: 0, pay_years: 0 };
      const withdrawn = await loadFixture(db, input(2, withoutCityOffice(files())), {
        now: THIRD,
      });
      expect(withdrawn.result.status).toBe('loaded');
      expect(await cityOffice()).toEqual(gone);
      const again = await loadFixture(db, input(3, withoutCityOffice(files())), { now: THIRD });
      expect(await changesOf(again.bundleId)).toEqual([]);

      await revertBundle(db, withdrawn.bundleId, THIRD);
      expect(await cityOffice()).toEqual(closed);
    },
  );

  it.each(liveAgain)(
    'a listed office keeps the holder the file names once the end of its government %s',
    async (_, files) => {
      const db = getTestDb();
      await loadFixture(db, input(0, cityEnded(cityBundle())), { now: NOW });
      expect(await cityOffice()).toMatchObject({ holders: 1, until: LAST_CITY_DAY });
      await loadFixture(db, input(1, files()), { now: LATER });
      expect(await cityOffice()).toEqual({
        retired: false,
        holders: 1,
        until: null,
        powers: 1,
        pay_years: 1,
      });
      expect((await office(officeSlug(1))).changed_at).toBe(LATER.toISOString());
    },
  );

  it('a moved last day is a material change of a listed office whose holder the file does not name', async () => {
    const db = getTestDb();
    const silent = (day: string): FixtureRows => {
      const files = cityEnded(cityBundle(), day);
      files.officeholders = rowsOf(files, 'officeholders').filter(
        (row) => row.office_key !== officeSlug(1),
      );
      return files;
    };
    await loadFixture(db, input(0, cityBundle()), { now: NOW });
    await loadFixture(db, input(1, silent(LAST_CITY_DAY)), { now: LATER });
    expect(await cityOffice()).toMatchObject({ holders: 1, until: LAST_CITY_DAY });
    await loadFixture(db, input(2, silent('2027-01-05')), { now: THIRD });
    expect(await cityOffice()).toMatchObject({ holders: 1, until: '2027-01-05' });
    expect((await office(officeSlug(1))).changed_at).toBe(THIRD.toISOString());
  });

  it('a holder the file says left on another day keeps that day when the last day moves', async () => {
    const db = getTestDb();
    const left = (day: string): FixtureRows => {
      const files = cityEnded(cityBundle(), day);
      holderRow(files, 1).until = LAST_CITY_DAY;
      return files;
    };
    await loadFixture(db, input(0, left(LAST_CITY_DAY)), { now: NOW });
    await loadFixture(db, input(1, left('2027-01-05')), { now: LATER });
    expect(await cityOffice()).toMatchObject({ holders: 1, until: LAST_CITY_DAY });
  });

  it('a holder closed on the last day has no ended term beside it, named by the file or not', async () => {
    const db = getTestDb();
    const marked = (files: FixtureRows): FixtureRows => {
      const holder = holderRow(files, 1);
      holder.term_ended_on = '2027-01-04';
      holder.field_meta = { term_ended_on: TERM_ENDED_PROOF };
      return files;
    };
    const dates = (): Promise<{ until: string | null; term_ended_on: string | null }[]> =>
      query(
        sql`select h.until::text as until, h.term_ended_on::text as term_ended_on
            from officeholders h join offices o on o.id = h.office_id where o.slug = ${officeSlug(1)}`,
      );
    await loadFixture(db, input(0, marked(cityBundle())), { now: NOW });
    expect(await dates()).toEqual([{ until: null, term_ended_on: '2027-01-04' }]);
    const named = await loadFixture(db, input(1, marked(cityEnded(cityBundle()))), { now: LATER });
    expect(await dates()).toEqual([{ until: LAST_CITY_DAY, term_ended_on: null }]);
    const again = await loadFixture(db, input(2, marked(cityEnded(cityBundle()))), { now: LATER });
    expect(await changesOf(again.bundleId)).toEqual([]);
    await revertBundle(db, named.bundleId, THIRD);
    expect(await dates()).toEqual([{ until: null, term_ended_on: '2027-01-04' }]);
    await loadFixture(db, input(3, withoutCityOffice(cityEnded(cityBundle()))), { now: THIRD });
    expect(await dates()).toEqual([{ until: LAST_CITY_DAY, term_ended_on: null }]);
  });

  it('a holder said to have begun after the last day is not closed before they began', async () => {
    const db = getTestDb();
    const lateStart = (files: FixtureRows): FixtureRows => {
      const holder = holderRow(files, 1);
      holder.since = '2027-01-12';
      holder.source_key = officeholderKey(officeSlug(1), String(holder.person_key), '2027-01-12');
      return files;
    };
    await loadFixture(db, input(0, lateStart(cityBundle())), { now: NOW });
    const named = await loadFixture(db, input(1, lateStart(cityEnded(cityBundle()))), {
      now: LATER,
    });
    expect(named.result.status).toBe('loaded');
    expect(await cityOffice()).toMatchObject({ holders: 1, until: null });
    const files = cityEnded(cityBundle());
    files.officeholders = rowsOf(files, 'officeholders').filter(
      (row) => row.office_key !== officeSlug(1),
    );
    const silent = await loadFixture(db, input(2, files), { now: THIRD });
    expect(await cityOffice()).toMatchObject({ holders: 1, until: null });
    expect(
      (await changesOf(silent.bundleId)).filter((change) => change.table_name === 'officeholders'),
    ).toEqual([]);
    expect((await office(officeSlug(1))).changed_at).toBe(NOW.toISOString());
  });

  it('a removed holder of an ended government goes, though no edition names the office', async () => {
    const db = getTestDb();
    const files = cityBundle();
    const key = String(holderRow(files, 1).source_key);
    await loadFixture(db, input(0, files), { now: NOW });
    const ended = withoutCityOffice(cityEnded(cityBundle()));
    await loadFixture(db, input(1, ended), { now: LATER });
    expect(await cityOffice()).toMatchObject({ holders: 1 });
    await insertSuppression(db, { targetTable: 'officeholders', targetKey: key, field: '*' });
    const { result } = await loadFixture(db, input(2, ended), { now: THIRD });
    expect(result.status).toBe('loaded');
    expect(await cityOffice()).toMatchObject({ holders: 0, powers: 1, pay_years: 1 });
  });

  it('a successor no row names rejects the bundle', async () => {
    const db = getTestDb();
    const files = cityEnded(cityBundle());
    placeRow(files, 'Fixture Cedar City').successor_key = 'census:999999';
    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.find((gate) => gate.name === 'references')?.passed).toBe(false);
  });
});

// The nation and its two offices (D-943): fixture rows only; the offices' names and slugs are made up.
const NATION_KEY = 'nation:US';
const NATION_WKB = squareWkbHex(-41, 29, -39, 31);
const CHIEF = 'zz-fixture-chief-executive';
const DEPUTY = 'zz-fixture-deputy-chief-executive';
const NEXT_DAY = '2028-11-07';
const LAST_DAY = '2024-11-05';
const ELECTORAL_PROOF = {
  source_url: 'https://example.test/fixture-apportionment',
  quote: 'Fixture quote: the fixture state has five electors.',
  confidence: 'high',
  checked_at: '2027-01-15T00:00:00.000Z',
};

function nationOffice(slug: string, typeId: string, title: string): Record<string, unknown> {
  const [template] = rowsOf(zzBundle({ today: TODAY, offices: 1 }), 'offices');
  return {
    ...template,
    source_key: slug,
    slug,
    jurisdiction_key: NATION_KEY,
    district_key: NATION_KEY,
    office_type_id: typeId,
    title,
    term_years: 4,
  };
}

/** An elector contest of the fixture state for `slug` on `day`; the deputy's carries no popular figures. */
function electorContest(slug: string, day: string, withElection: boolean): Record<string, unknown> {
  const chief = slug === CHIEF;
  return {
    source_key: `${slug}|${day}|ZZ`,
    office_key: slug,
    election_key: withElection ? electionKey(slug, day, 'general', null) : null,
    election_date: day,
    state: 'ZZ',
    unit: 'state',
    allocation: 'statewide',
    electoral_votes: 5,
    total_votes: chief ? 1000 : null,
    winner_votes: chief ? 600 : null,
    margin_votes: chief ? 250 : null,
    candidates: [
      {
        name: 'Fixture Candidate One',
        party: null,
        votes: chief ? 600 : null,
        electoral_votes: 5,
        winner: true,
      },
      {
        name: 'Fixture Candidate Two',
        party: null,
        votes: chief ? 350 : null,
        electoral_votes: 0,
        winner: false,
      },
    ],
    certified: true,
    ballot_tracks: null,
    source_url: 'https://example.test/fixture-electoral-results',
    checked_at: '2027-01-15T00:00:00.000Z',
    field_meta: { electoral_votes: ELECTORAL_PROOF },
  };
}

/** The ZZ bundle with the nation, its district, the two offices with their next general, and `contests`. */
function nationBundle(contests: readonly Record<string, unknown>[]): FixtureRows {
  const files = zzBundle({ today: TODAY });
  rowsOf(files, 'jurisdictions').push({
    source_key: NATION_KEY,
    kind: 'nation',
    name: 'Fixture Nation',
    state: 'US',
    census_id: null,
    parent_key: null,
    population: null,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: null,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  });
  rowsOf(files, 'districts').push({
    source_key: NATION_KEY,
    jurisdiction_key: NATION_KEY,
    name: 'Fixture Nation',
    level: 'federal',
    geometry_quality: 'exact',
    geom_hash: sha256Hex(NATION_WKB),
    population: null,
    population_18: null,
    lean: null,
    lean_basis: null,
    field_meta: {},
  });
  rowsOf(files, 'offices').push(
    nationOffice(CHIEF, 'us-president', 'Fixture Chief Executive'),
    nationOffice(DEPUTY, 'us-vice-president', 'Fixture Deputy Chief Executive'),
  );
  for (const slug of [CHIEF, DEPUTY]) {
    rowsOf(files, 'elections').push({
      source_key: electionKey(slug, NEXT_DAY, 'general', null),
      office_key: slug,
      election_date: NEXT_DAY,
      kind: 'general',
      party: null,
      turnout_class: 'presidential_general',
      deadline_conflict: null,
      field_meta: {},
    });
  }
  files.elector_contests = [...contests];
  return files;
}

/** The ZZ geometry with the nation's square in a file of its own. */
function nationGeometry(): NonNullable<FixtureBundleInput['geometry']> {
  const geometry = zzGeometry();
  geometry.states.US = [
    {
      source_key: NATION_KEY,
      lookup_wkb: NATION_WKB,
      display_wkb: NATION_WKB,
      label_point: [-40, 30],
      outline_svg: 'M0 0L1000 0L1000 1000L0 1000Z',
      outline_bbox: [0, 0, 1000, 1000],
      geom_hash: sha256Hex(NATION_WKB),
    },
  ];
  return geometry;
}

function nationInput(minute: number, files: FixtureRows): FixtureBundleInput {
  return { ...input(minute, files), geometry: nationGeometry() };
}

type StoredContest = {
  id: string;
  source_key: string;
  office_id: string;
  election_id: string | null;
  election_date: string;
  state: string;
  total_votes: number | null;
  candidates: unknown;
  field_meta: unknown;
};

async function storedContests(): Promise<StoredContest[]> {
  return query<StoredContest>(
    sql`select id, source_key, office_id, election_id, election_date::text, state, total_votes,
               candidates, field_meta
        from elector_contests order by source_key`,
  );
}

describe('loadBundle with the nation and elector contests', () => {
  it('a bundle with the nation, two offices and two elector contests loads', async () => {
    const db = getTestDb();
    const files = nationBundle([
      electorContest(CHIEF, LAST_DAY, false),
      electorContest(CHIEF, NEXT_DAY, true),
    ]);
    const { bundleId, result } = await loadFixture(db, nationInput(0, files), { now: NOW });
    expect(result.status).toBe('loaded');

    const [nation] = await query<{ id: string; kind: string; state: string }>(
      sql`select id, kind, state from jurisdictions where source_key = ${NATION_KEY}`,
    );
    expect(nation).toEqual({
      id: civicId('jurisdictions', NATION_KEY),
      kind: 'nation',
      state: 'US',
    });
    const offices = await query<{ slug: string; state: string; office_type_id: string }>(
      sql`select slug, state, office_type_id from offices
          where jurisdiction_id = ${civicId('jurisdictions', NATION_KEY)}::uuid order by slug`,
    );
    expect(offices).toEqual([
      { slug: CHIEF, state: 'US', office_type_id: 'us-president' },
      { slug: DEPUTY, state: 'US', office_type_id: 'us-vice-president' },
    ]);

    const contests = await storedContests();
    expect(contests).toEqual([
      {
        id: civicId('elector_contests', `${CHIEF}|${LAST_DAY}|ZZ`),
        source_key: `${CHIEF}|${LAST_DAY}|ZZ`,
        office_id: civicId('offices', CHIEF),
        election_id: null, // no election row of that year: the key is null
        election_date: LAST_DAY,
        state: 'ZZ',
        total_votes: 1000,
        candidates: electorContest(CHIEF, LAST_DAY, false).candidates,
        field_meta: { electoral_votes: ELECTORAL_PROOF },
      },
      {
        id: civicId('elector_contests', `${CHIEF}|${NEXT_DAY}|ZZ`),
        source_key: `${CHIEF}|${NEXT_DAY}|ZZ`,
        office_id: civicId('offices', CHIEF),
        election_id: civicId('elections', electionKey(CHIEF, NEXT_DAY, 'general', null)),
        election_date: NEXT_DAY,
        state: 'ZZ',
        total_votes: 1000,
        candidates: electorContest(CHIEF, NEXT_DAY, true).candidates,
        field_meta: { electoral_votes: ELECTORAL_PROOF },
      },
    ]);
    expect(result.stats.counts.elector_contests).toEqual({
      rows: 2,
      inserted: 2,
      updated: 0,
      retired: 0,
    });
    const inserted = (await changesOf(bundleId)).filter(
      (change) => change.table_name === 'elector_contests',
    );
    expect(inserted.map((change) => [change.op, change.before])).toEqual([
      ['insert', null],
      ['insert', null],
    ]);

    // The same rows again write nothing.
    const again = await loadFixture(db, nationInput(1, files), { now: LATER });
    expect(again.result.status).toBe('loaded');
    expect(await changesOf(again.bundleId)).toEqual([]);
  });

  it('a second bundle without the 2024 contests keeps them', async () => {
    const db = getTestDb();
    await loadFixture(
      db,
      nationInput(
        0,
        nationBundle([
          electorContest(CHIEF, LAST_DAY, false),
          electorContest(DEPUTY, LAST_DAY, false),
        ]),
      ),
      { now: NOW },
    );
    const before = await storedContests();
    expect(before).toHaveLength(2);

    const second = nationBundle([
      electorContest(CHIEF, NEXT_DAY, true),
      electorContest(DEPUTY, NEXT_DAY, true),
    ]);
    const { bundleId, result } = await loadFixture(db, nationInput(1, second), { now: LATER });
    expect(result.status).toBe('loaded');
    const after = await storedContests();
    expect(after.map((row) => row.source_key)).toEqual([
      `${CHIEF}|${LAST_DAY}|ZZ`,
      `${CHIEF}|${NEXT_DAY}|ZZ`,
      `${DEPUTY}|${LAST_DAY}|ZZ`,
      `${DEPUTY}|${NEXT_DAY}|ZZ`,
    ]);
    // The 2024 rows are untouched, and the Vice President's carry no popular figures.
    expect(after.filter((row) => row.election_date === LAST_DAY)).toEqual(before);
    expect(after.find((row) => row.source_key === `${DEPUTY}|${LAST_DAY}|ZZ`)?.total_votes).toBe(
      null,
    );
    expect(
      (await changesOf(bundleId))
        .filter((change) => change.table_name === 'elector_contests')
        .map((change) => change.op),
    ).toEqual(['insert', 'insert']);

    // A revert removes what the second load inserted and keeps the first load's rows.
    await revertBundle(db, bundleId, THIRD);
    expect(await storedContests()).toEqual(before);
  });

  it('a changed contest is updated and a revert restores it', async () => {
    const db = getTestDb();
    const first = electorContest(CHIEF, LAST_DAY, false);
    await loadFixture(db, nationInput(0, nationBundle([first])), { now: NOW });
    const before = await storedContests();
    const changed = { ...first, total_votes: 1001, winner_votes: 601 };
    const { bundleId, result } = await loadFixture(db, nationInput(1, nationBundle([changed])), {
      now: LATER,
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.counts.elector_contests).toEqual({
      rows: 1,
      inserted: 0,
      updated: 1,
      retired: 0,
    });
    const [update] = (await changesOf(bundleId)).filter(
      (change) => change.table_name === 'elector_contests',
    );
    expect(update?.op).toBe('update');
    expect(update?.before).toMatchObject({ total_votes: 1000, winner_votes: 600 });
    expect((await storedContests())[0]?.total_votes).toBe(1001);
    await revertBundle(db, bundleId, THIRD);
    expect(await storedContests()).toEqual(before);
  });

  it('an elector contest with an unknown office key rejects the bundle', async () => {
    const db = getTestDb();
    const stray = {
      ...electorContest(CHIEF, LAST_DAY, false),
      office_key: 'zz-fixture-no-such-office',
    };
    const { result } = await loadFixture(db, nationInput(0, nationBundle([stray])), { now: NOW });
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.find((gate) => gate.name === 'references')?.passed).toBe(false);
    expect(await count('elector_contests')).toBe(0);
  });

  it('an elector contest candidate shaped like an address rejects the bundle', async () => {
    const db = getTestDb();
    const contest = electorContest(CHIEF, LAST_DAY, false);
    const [candidate] = contest.candidates as { name: string }[];
    if (candidate === undefined) {
      throw new Error('No fixture candidate.');
    }
    candidate.name = 'Fixture 12 Main Street';
    const { result } = await loadFixture(db, nationInput(0, nationBundle([contest])), { now: NOW });
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.find((gate) => gate.name === 'personal_data')?.passed).toBe(false);
    expect(await count('elector_contests')).toBe(0);
  });
});

describe('loadBundle with party proof and parties', () => {
  const ROSTER_PROOF = {
    source_url: 'https://example.test/fixture-roster',
    quote: 'Fixture Party',
    confidence: 'high',
    checked_at: '2027-01-15T05:00:00.000Z',
    second_source_url: 'https://example.test/fixture-candidates',
  };
  const NEWER_PROOF = {
    source_url: 'https://example.test/fixture-filings',
    quote: 'Fixture Other Party',
    confidence: 'medium',
    checked_at: '2027-01-16T05:00:00.000Z',
    conflict: [
      {
        value: 'fixture_party',
        source_url: 'https://example.test/fixture-roster',
        quote: 'Fixture Party',
        checked_at: '2027-01-15T05:00:00.000Z',
      },
    ],
  };
  const FIXTURE_PARTY = {
    source_key: 'fixture_party',
    key: 'fixture_party',
    name: 'Fixture Party',
    source_url: 'https://example.test/fixture-party-list',
    checked_at: '2027-01-15T05:00:00.000Z',
  };
  const OTHER_PARTY = {
    source_key: 'fixture_other',
    key: 'fixture_other',
    name: 'Fixture Other Party',
    source_url: 'https://example.test/fixture-party-list',
    checked_at: '2027-01-15T05:00:00.000Z',
  };

  /** The ZZ bundle with every person in `party` with `proof`, and the parties rows given. */
  function partyBundle(
    party: string,
    proof: Record<string, unknown>,
    parties: Record<string, unknown>[],
  ): FixtureRows {
    const files = zzBundle({ today: TODAY });
    for (const person of rowsOf(files, 'people')) {
      person.party = party;
      person.field_meta = { party: proof };
    }
    files.parties = parties;
    return files;
  }

  type PartyRow = { key: string; name: string; source_url: string | null; checked_at: string };

  async function partyRows(): Promise<PartyRow[]> {
    return query<PartyRow>(
      sql`select key, name, source_url, ${iso('checked_at')} as checked_at from parties order by key`,
    );
  }

  async function personBySlug(slug: string): Promise<{ party: string; field_meta: unknown }> {
    return only(
      await query<{ party: string; field_meta: unknown }>(
        sql`select party, field_meta from people where slug = ${slug}`,
      ),
    );
  }

  it('a bundle with parties and people proofs loads', async () => {
    const db = getTestDb();
    const files = partyBundle('fixture_party', ROSTER_PROOF, [FIXTURE_PARTY, OTHER_PARTY]);
    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('loaded');
    const people = await query<{ party: string; field_meta: unknown }>(
      sql`select party, field_meta from people`,
    );
    expect(people).toHaveLength(20);
    for (const person of people) {
      expect(person).toEqual({ party: 'fixture_party', field_meta: { party: ROSTER_PROOF } });
    }
    expect(await partyRows()).toEqual([
      {
        key: 'fixture_other',
        name: 'Fixture Other Party',
        source_url: 'https://example.test/fixture-party-list',
        checked_at: '2027-01-15T05:00:00.000Z',
      },
      {
        key: 'fixture_party',
        name: 'Fixture Party',
        source_url: 'https://example.test/fixture-party-list',
        checked_at: '2027-01-15T05:00:00.000Z',
      },
    ]);
    expect(result.stats.counts.parties).toEqual({ rows: 2, inserted: 2, updated: 0, retired: 0 });

    // The same rows again write nothing.
    const again = await loadFixture(db, input(1, files), { now: LATER });
    expect(again.result.status).toBe('loaded');
    expect(await changesOf(again.bundleId)).toEqual([]);
    expect(again.result.stats.counts.parties).toEqual({
      rows: 2,
      inserted: 0,
      updated: 0,
      retired: 0,
    });
  });

  it('a second bundle without one party keeps it', async () => {
    const db = getTestDb();
    await loadFixture(
      db,
      input(0, partyBundle('fixture_party', ROSTER_PROOF, [FIXTURE_PARTY, OTHER_PARTY])),
      { now: NOW },
    );
    const renamed = {
      ...FIXTURE_PARTY,
      name: 'Fixture Party of ZZ',
      checked_at: '2027-01-16T05:00:00.000Z',
    };
    const second = await loadFixture(
      db,
      input(1, partyBundle('fixture_party', ROSTER_PROOF, [renamed])),
      { now: LATER },
    );
    expect(second.result.status).toBe('loaded');
    expect(second.result.stats.counts.parties).toEqual({
      rows: 1,
      inserted: 0,
      updated: 1,
      retired: 0,
    });
    expect((await partyRows()).map((row) => [row.key, row.name, row.checked_at])).toEqual([
      ['fixture_other', 'Fixture Other Party', '2027-01-15T05:00:00.000Z'],
      ['fixture_party', 'Fixture Party of ZZ', '2027-01-16T05:00:00.000Z'],
    ]);
    // No bundle change names a party, so a revert never removes a name.
    expect(
      (await changesOf(second.bundleId)).filter((change) => change.table_name === 'parties'),
    ).toEqual([]);

    // A bundle with no parties file leaves the table untouched.
    const third = await loadFixture(db, input(2, zzBundle({ today: TODAY })), { now: THIRD });
    expect(third.result.status).toBe('loaded');
    expect(third.result.stats.counts.parties).toBeUndefined();
    expect(await partyRows()).toHaveLength(2);
  });

  it('an overridden party keeps its proof', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, partyBundle('fixture_party', ROSTER_PROOF, [FIXTURE_PARTY])), {
      now: NOW,
    });
    const admin = newId();
    const at = NOW.toISOString();
    const adminProof = { ...ROSTER_PROOF, source_url: 'https://example.test/fixture-admin-check' };
    await db.execute(
      sql`update people set party = 'fixture_admin',
            field_meta = jsonb_build_object('party', ${JSON.stringify(adminProof)}::jsonb),
            overrides = jsonb_build_object('party', jsonb_build_object('value', 'fixture_admin',
              'suppressed', false, 'by', ${admin}::text, 'role', 'admin', 'at', ${at}::text))
          where slug = 'fixture-holder-001'`,
    );

    const second = await loadFixture(
      db,
      input(1, partyBundle('fixture_other', NEWER_PROOF, [OTHER_PARTY])),
      { now: LATER },
    );
    expect(second.result.status).toBe('loaded');
    expect(await personBySlug('fixture-holder-001')).toEqual({
      party: 'fixture_admin',
      field_meta: { party: adminProof },
    });
    expect(await personBySlug('fixture-holder-002')).toEqual({
      party: 'fixture_other',
      field_meta: { party: NEWER_PROOF },
    });
    const updates = (await changesOf(second.bundleId)).filter(
      (change) => change.table_name === 'people',
    );
    expect(updates).toHaveLength(19);
    expect(updates[0]?.before).toMatchObject({
      party: 'fixture_party',
      field_meta: { party: ROSTER_PROOF },
    });

    // A revert puts the earlier proof back and leaves the overridden person as the admin set it.
    await revertBundle(db, second.bundleId, THIRD);
    expect(await personBySlug('fixture-holder-002')).toEqual({
      party: 'fixture_party',
      field_meta: { party: ROSTER_PROOF },
    });
    expect(await personBySlug('fixture-holder-001')).toEqual({
      party: 'fixture_admin',
      field_meta: { party: adminProof },
    });
  });

  it('a person of an earlier revision loads with empty proof', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    for (const person of rowsOf(files, 'people')) {
      expect('field_meta' in person).toBe(false);
    }
    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('loaded');
    const [row] = await query<{ n: number }>(
      sql`select count(*)::int as n from people where field_meta = '{}'::jsonb`,
    );
    expect(row?.n).toBe(20);
  });
});

// The pay maximum (D-942 O-C): fixture rows only; the statute, the amounts and the URL are made up.
const PAY_MAX_PROOF = {
  source_url: 'https://example.test/fixture-pay-statute',
  quote:
    'Fixture quote: a member may be paid up to $100 a meeting and not more than $2,400 a year.',
  confidence: 'medium',
  checked_at: '2027-01-15T00:00:00.000Z',
};

type PayMax = {
  pay_max_cents: number | null;
  pay_max_period: string | null;
  pay_max_annual_cents: number | null;
  pay_amount_cents: number | null;
  pay_annual_cents: number | null;
  field_meta: Record<string, unknown>;
};

async function payMaxOf(slug: string): Promise<PayMax> {
  return only(
    await query<PayMax>(
      sql`select pay_max_cents::int as pay_max_cents, pay_max_period,
                 pay_max_annual_cents::int as pay_max_annual_cents,
                 pay_amount_cents::int as pay_amount_cents, pay_annual_cents::int as pay_annual_cents,
                 field_meta
          from offices where slug = ${slug}`,
    ),
  );
}

/** The ZZ bundle with a per-meeting maximum and an annual cap on office 1. */
function payMaxBundle(maxCents: number): FixtureRows {
  const files = zzBundle({ today: TODAY });
  const first = rowsOf(files, 'offices').find((row) => row.source_key === officeSlug(1));
  if (first === undefined) {
    throw new Error('No office 1.');
  }
  first.pay_max_cents = maxCents;
  first.pay_max_period = 'meeting';
  first.pay_max_annual_cents = 240_000;
  first.field_meta = {
    pay_max_cents: PAY_MAX_PROOF,
    pay_max_period: PAY_MAX_PROOF,
    pay_max_annual_cents: PAY_MAX_PROOF,
  };
  return files;
}

describe('loadBundle with pay maximums', () => {
  it('an office with a pay maximum loads it as given', async () => {
    const db = getTestDb();
    const { result } = await loadFixture(db, input(0, payMaxBundle(10_000)), { now: NOW });
    expect(result.status).toBe('loaded');
    expect(await payMaxOf(officeSlug(1))).toEqual({
      pay_max_cents: 10_000,
      pay_max_period: 'meeting',
      pay_max_annual_cents: 240_000,
      // A maximum is never pay.
      pay_amount_cents: null,
      pay_annual_cents: null,
      field_meta: {
        pay_max_cents: PAY_MAX_PROOF,
        pay_max_period: PAY_MAX_PROOF,
        pay_max_annual_cents: PAY_MAX_PROOF,
      },
    });
    expect(await payMaxOf(officeSlug(2))).toMatchObject({
      pay_max_cents: null,
      pay_max_period: null,
      pay_max_annual_cents: null,
    });
    // The same rows again write nothing and leave changed_at alone.
    const again = await loadFixture(db, input(1, payMaxBundle(10_000)), { now: LATER });
    expect(again.result.status).toBe('loaded');
    expect(await changesOf(again.bundleId)).toEqual([]);
    expect((await office(officeSlug(1))).changed_at).toBe(NOW.toISOString());
  });

  it('a change of the maximum alone marks the office changed', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, payMaxBundle(10_000)), { now: NOW });
    const { bundleId, result } = await loadFixture(db, input(1, payMaxBundle(12_500)), {
      now: LATER,
    });
    expect(result.status).toBe('loaded');
    expect(await payMaxOf(officeSlug(1))).toMatchObject({
      pay_max_cents: 12_500,
      pay_max_period: 'meeting',
      pay_max_annual_cents: 240_000,
    });
    const one = await office(officeSlug(1));
    expect(one.changed_at).toBe(LATER.toISOString());
    expect(one.updated_at).toBe(LATER.toISOString());
    expect((await office(officeSlug(2))).changed_at).toBe(NOW.toISOString());
    const updates = (await changesOf(bundleId)).filter((change) => change.table_name === 'offices');
    expect(updates).toHaveLength(1);
    expect(updates[0]?.before).toMatchObject({ pay_max_cents: 10_000 });

    // A revert puts the earlier maximum back.
    await revertBundle(db, bundleId, THIRD);
    expect((await payMaxOf(officeSlug(1))).pay_max_cents).toBe(10_000);
  });

  it('an office of an earlier revision loads with no maximum', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    for (const row of rowsOf(files, 'offices')) {
      delete row.pay_max_cents;
      delete row.pay_max_period;
      delete row.pay_max_annual_cents;
    }
    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('loaded');
    const [row] = await query<{ n: number; total: number }>(
      sql`select count(*) filter (where pay_max_cents is null and pay_max_period is null
                                    and pay_max_annual_cents is null)::int as n,
                 count(*)::int as total
          from offices`,
    );
    expect(row?.total).toBeGreaterThan(0);
    expect(row?.n).toBe(row?.total);
  });

  it('the table refuses a maximum of another period or below zero', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, payMaxBundle(10_000)), { now: NOW });
    const slug = officeSlug(1);
    await expect(
      db.execute(sql`update offices set pay_max_period = 'week' where slug = ${slug}`),
    ).rejects.toThrow();
    await expect(
      db.execute(sql`update offices set pay_max_cents = -1 where slug = ${slug}`),
    ).rejects.toThrow();
    await expect(
      db.execute(sql`update offices set pay_max_annual_cents = -1 where slug = ${slug}`),
    ).rejects.toThrow();
    await db.execute(sql`update offices set pay_max_period = 'day' where slug = ${slug}`);
    expect((await payMaxOf(slug)).pay_max_period).toBe('day');
  });

  it('a placeholder with a pay maximum rejects the bundle', async () => {
    const db = getTestDb();
    const files = payMaxBundle(10_000);
    const first = rowsOf(files, 'offices').find((row) => row.source_key === officeSlug(1));
    if (first === undefined) {
      throw new Error('No office 1.');
    }
    first.placeholder = true;
    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('rejected');
    expect(await count('offices')).toBe(0);
  });
});

describe('loadBundle with pay minimums', () => {
  const LAW = {
    source_url: 'https://example.test/fixture-code',
    quote: 'The salary shall be not less than $30,000 a year.',
    confidence: 'high',
    checked_at: '2027-01-15T00:00:00.000Z',
  };

  /** The ZZ bundle with a yearly minimum on office 1. */
  function payMinBundle(cents: number): FixtureRows {
    const files = zzBundle({ today: TODAY });
    const seat = only(rowsOf(files, 'offices').filter((row) => row.source_key === officeSlug(1)));
    seat.pay_min_cents = cents;
    seat.pay_min_period = 'year';
    seat.pay_min_annual_cents = cents;
    seat.field_meta = { pay_min_cents: LAW };
    return files;
  }

  async function minimums(): Promise<Record<string, unknown>[]> {
    return query(
      sql`select slug, pay_min_cents::int as cents, pay_min_period as period,
                 pay_min_annual_cents::int as annual, field_meta,
                 coalesce(pay_amount_cents, pay_annual_cents, pay_max_cents, pay_max_annual_cents,
                          pay_sort_cents, term_pay_cents, effective_hourly_cents) as pay
          from offices where pay_min_cents is not null order by slug`,
    );
  }

  it('the minimum loads with its proof, is never pay, and the same rows again write nothing', async () => {
    const db = getTestDb();
    const { result } = await loadFixture(db, input(0, payMinBundle(3_000_000)), { now: NOW });
    expect(result.status).toBe('loaded');
    expect(await minimums()).toEqual([
      {
        slug: officeSlug(1),
        cents: 3_000_000,
        period: 'year',
        annual: 3_000_000,
        field_meta: { pay_min_cents: LAW },
        pay: null,
      },
    ]);
    const again = await loadFixture(db, input(1, payMinBundle(3_000_000)), { now: LATER });
    expect(again.result.status).toBe('loaded');
    expect(await changesOf(again.bundleId)).toEqual([]);
  });

  it('a changed minimum marks the office changed, and a revert restores it', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, payMinBundle(3_000_000)), { now: NOW });
    const { bundleId } = await loadFixture(db, input(1, payMinBundle(3_600_000)), { now: LATER });
    expect(await minimums()).toMatchObject([{ cents: 3_600_000 }]);
    expect((await office(officeSlug(1))).changed_at).toBe(LATER.toISOString());
    expect((await office(officeSlug(2))).changed_at).toBe(NOW.toISOString());
    await revertBundle(db, bundleId, THIRD);
    expect(await minimums()).toMatchObject([{ cents: 3_000_000, annual: 3_000_000 }]);
  });

  it('the table refuses a minimum of another period or below zero', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, payMinBundle(3_000_000)), { now: NOW });
    for (const change of [
      sql`pay_min_period = 'week'`,
      sql`pay_min_cents = -1`,
      sql`pay_min_annual_cents = -1`,
    ]) {
      await expect(
        db.execute(sql`update offices set ${change} where slug = ${officeSlug(1)}`),
      ).rejects.toThrow();
    }
  });
});

describe('loadBundle with an unknown number of seats', () => {
  async function unknownSeats(): Promise<{ slug: string; placeholder: boolean; seats: number }[]> {
    return query(
      sql`select slug, placeholder, seats from offices where not seats_known order by slug`,
    );
  }

  /** The ZZ bundle whose office 1 has an unknown number of seats. */
  function unknownSeatsBundle(): FixtureRows {
    const files = zzBundle({ today: TODAY });
    const seat = only(rowsOf(files, 'offices').filter((row) => row.source_key === officeSlug(1)));
    Object.assign(seat, { seats: 1, body_size: null, seats_up_next: null, seats_known: false });
    return files;
  }

  it('the flag loads on that office alone, and the same rows again write nothing', async () => {
    const db = getTestDb();
    const { result } = await loadFixture(db, input(0, unknownSeatsBundle()), { now: NOW });
    expect(result.status).toBe('loaded');
    expect(await unknownSeats()).toEqual([{ slug: officeSlug(1), placeholder: false, seats: 1 }]);
    const again = await loadFixture(db, input(1, unknownSeatsBundle()), { now: LATER });
    expect(again.result.status).toBe('loaded');
    expect(await changesOf(again.bundleId)).toEqual([]);
  });

  it('an edition without the flag reads known, and a revert puts the flag back', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, unknownSeatsBundle()), { now: NOW });
    const files = unknownSeatsBundle();
    for (const row of rowsOf(files, 'offices')) {
      delete row.seats_known;
    }
    const { bundleId, result } = await loadFixture(db, input(1, files), { now: LATER });
    expect(result.status).toBe('loaded');
    expect(await unknownSeats()).toEqual([]);
    expect(only(await changesOf(bundleId)).before).toMatchObject({ seats_known: false });
    await revertBundle(db, bundleId, THIRD);
    expect(await unknownSeats()).toHaveLength(1);
  });

  it('learning or losing the number of seats is a material change', async () => {
    const db = getTestDb();
    const files = (known: boolean): FixtureRows => {
      const rows = unknownSeatsBundle();
      only(rowsOf(rows, 'offices').filter((row) => row.source_key === officeSlug(1))).seats_known =
        known;
      return rows;
    };
    await loadFixture(db, input(0, files(true)), { now: NOW });
    await loadFixture(db, input(1, files(false)), { now: LATER });
    expect((await office(officeSlug(1))).changed_at).toBe(LATER.toISOString());
    expect((await office(officeSlug(2))).changed_at).toBe(NOW.toISOString());
    await loadFixture(db, input(2, files(true)), { now: THIRD });
    expect((await office(officeSlug(1))).changed_at).toBe(THIRD.toISOString());
  });

  it('a number of seats an admin stated is known, after the next edition and after its revert', async () => {
    const db = getTestDb();
    const first = await loadFixture(db, input(0, unknownSeatsBundle()), { now: NOW });
    expect(first.result.status).toBe('loaded');
    await db.execute(
      sql`update offices set seats = 5, overrides = overrides || '{"seats": {"value": 5}}'::jsonb
          where slug = ${officeSlug(1)}`,
    );
    const second = await loadFixture(db, input(1, unknownSeatsBundle()), { now: LATER });
    expect(second.result.status).toBe('loaded');
    expect(await unknownSeats()).toEqual([]);
    const again = await loadFixture(db, input(2, unknownSeatsBundle()), { now: THIRD });
    expect(await changesOf(again.bundleId)).toEqual([]);
    await revertBundle(db, second.bundleId, THIRD);
    expect(await unknownSeats()).toEqual([]);
    expect(await query(sql`select seats from offices where slug = ${officeSlug(1)}`)).toEqual([
      { seats: 5 },
    ]);
  });
});

describe('loadBundle with district registrations', () => {
  const ZZ_DISTRICT_KEYS = [
    ZZ_DISTRICTS.state,
    ZZ_DISTRICTS.alder,
    ZZ_DISTRICTS.birch,
    ZZ_DISTRICTS.cedar,
    ZZ_DISTRICTS.water,
  ];
  const COUNT_DATES = ['2024-11-05', '2025-06-01', '2026-06-01', '2026-11-03'];

  function registration(
    districtKey: string,
    asOf: string,
    basis: 'eavs' | 'state_statistics',
    registered: number,
    active: number | null,
  ): Record<string, unknown> {
    return {
      source_key: `${districtKey}|${asOf}|${basis}`,
      district_key: districtKey,
      as_of: asOf,
      registered,
      active,
      basis,
      source_url: `https://example.test/fixture-registration-${basis.replace('_', '-')}`,
      quote: `Fixture: ${String(registered)} registered as of ${asOf}`,
      checked_at: '2027-01-15T05:00:00.000Z',
    };
  }

  /** The ZZ bundle carrying `rows` as its registrations file. */
  function registrationBundle(rows: Record<string, unknown>[]): FixtureRows {
    const files = zzBundle({ today: TODAY });
    files.district_registrations = rows;
    return files;
  }

  /** Twenty rows: one count of each ZZ district on each of four dates. */
  function twentyRows(): Record<string, unknown>[] {
    return ZZ_DISTRICT_KEYS.flatMap((key, index) =>
      COUNT_DATES.map((asOf, at) => registration(key, asOf, 'eavs', 1000 * (index + 1) + at, null)),
    );
  }

  type StoredRegistration = {
    id: string;
    source_key: string;
    district_id: string;
    as_of: string;
    registered: number;
    active: number | null;
    basis: string;
    source_url: string;
    quote: string | null;
    checked_at: string;
    retired_at: string | null;
  };

  async function storedRegistrations(): Promise<StoredRegistration[]> {
    return query<StoredRegistration>(
      sql`select id, source_key, district_id, as_of::text as as_of, registered, active, basis,
                 source_url, quote, ${iso('checked_at')} as checked_at, ${iso('retired_at')} as retired_at
          from district_registrations order by source_key`,
    );
  }

  it('a bundle with two registration rows loads them', async () => {
    const db = getTestDb();
    const eavs = registration(ZZ_DISTRICTS.alder, '2026-11-03', 'eavs', 9000, 8100);
    const state = registration(ZZ_DISTRICTS.alder, '2026-11-01', 'state_statistics', 9100, null);
    const files = registrationBundle([eavs, state]);
    const { bundleId, result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('loaded');

    const alderId = civicId('districts', ZZ_DISTRICTS.alder);
    expect(await storedRegistrations()).toEqual([
      {
        id: civicId('district_registrations', `${ZZ_DISTRICTS.alder}|2026-11-01|state_statistics`),
        source_key: `${ZZ_DISTRICTS.alder}|2026-11-01|state_statistics`,
        district_id: alderId,
        as_of: '2026-11-01',
        registered: 9100,
        active: null,
        basis: 'state_statistics',
        source_url: 'https://example.test/fixture-registration-state-statistics',
        quote: 'Fixture: 9100 registered as of 2026-11-01',
        checked_at: '2027-01-15T05:00:00.000Z',
        retired_at: null,
      },
      {
        id: civicId('district_registrations', `${ZZ_DISTRICTS.alder}|2026-11-03|eavs`),
        source_key: `${ZZ_DISTRICTS.alder}|2026-11-03|eavs`,
        district_id: alderId,
        as_of: '2026-11-03',
        registered: 9000,
        active: 8100,
        basis: 'eavs',
        source_url: 'https://example.test/fixture-registration-eavs',
        quote: 'Fixture: 9000 registered as of 2026-11-03',
        checked_at: '2027-01-15T05:00:00.000Z',
        retired_at: null,
      },
    ]);
    expect(result.stats.counts.district_registrations).toEqual({
      rows: 2,
      inserted: 2,
      updated: 0,
      retired: 0,
    });
    const inserted = (await changesOf(bundleId)).filter(
      (change) => change.table_name === 'district_registrations',
    );
    expect(inserted.map((change) => [change.op, change.before])).toEqual([
      ['insert', null],
      ['insert', null],
    ]);

    // The same rows again write nothing.
    const again = await loadFixture(db, input(1, files), { now: LATER });
    expect(again.result.status).toBe('loaded');
    expect(await changesOf(again.bundleId)).toEqual([]);
  });

  it('the next full bundle without one retires it, and a revert brings it back', async () => {
    const db = getTestDb();
    const rows = twentyRows();
    await loadFixture(db, input(0, registrationBundle(rows)), { now: NOW });
    expect(await storedRegistrations()).toHaveLength(20);

    const [dropped, ...kept] = rows;
    const droppedKey = String(dropped?.source_key);
    const second = await loadFixture(db, input(1, registrationBundle(kept)), { now: LATER });
    expect(second.result.status).toBe('loaded');
    const stored = await storedRegistrations();
    // Retired, never deleted.
    expect(stored).toHaveLength(20);
    expect(stored.filter((row) => row.retired_at !== null)).toEqual([
      expect.objectContaining({ source_key: droppedKey, retired_at: LATER.toISOString() }),
    ]);
    expect(second.result.stats.counts.district_registrations).toEqual({
      rows: 19,
      inserted: 0,
      updated: 0,
      retired: 1,
    });
    const retire = (await changesOf(second.bundleId)).filter(
      (change) => change.table_name === 'district_registrations',
    );
    expect(retire).toEqual([
      {
        table_name: 'district_registrations',
        op: 'retire',
        row_key: { id: civicId('district_registrations', droppedKey) },
        before: { retired_at: null },
      },
    ]);

    await revertBundle(db, second.bundleId, THIRD);
    expect((await storedRegistrations()).every((row) => row.retired_at === null)).toBe(true);
  });

  it('a reappearing row is un-retired, and a bundle without the file leaves the rows alone', async () => {
    const db = getTestDb();
    const rows = twentyRows();
    await loadFixture(db, input(0, registrationBundle(rows)), { now: NOW });
    await loadFixture(db, input(1, registrationBundle(rows.slice(1))), { now: LATER });
    expect((await storedRegistrations()).filter((row) => row.retired_at !== null)).toHaveLength(1);

    const third = await loadFixture(db, input(2, registrationBundle(rows)), { now: THIRD });
    expect(third.result.status).toBe('loaded');
    expect((await storedRegistrations()).every((row) => row.retired_at === null)).toBe(true);
    const update = (await changesOf(third.bundleId)).filter(
      (change) => change.table_name === 'district_registrations',
    );
    expect(update.map((change) => change.op)).toEqual(['update']);
    expect(update[0]?.before?.retired_at).not.toBeNull();

    const before = await storedRegistrations();
    const fourth = await loadFixture(db, input(3, zzBundle({ today: TODAY })), {
      now: new Date('2027-01-18T06:00:00Z'),
    });
    expect(fourth.result.status).toBe('loaded');
    expect(fourth.result.stats.counts.district_registrations).toBeUndefined();
    expect(await storedRegistrations()).toEqual(before);
  });

  it('a changed count is updated and a revert restores it', async () => {
    const db = getTestDb();
    const first = registration(ZZ_DISTRICTS.birch, '2026-11-03', 'eavs', 5000, 4500);
    await loadFixture(db, input(0, registrationBundle([first])), { now: NOW });
    const before = await storedRegistrations();
    const changed = { ...first, registered: 5050, active: 4600 };
    const { bundleId, result } = await loadFixture(db, input(1, registrationBundle([changed])), {
      now: LATER,
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.counts.district_registrations).toEqual({
      rows: 1,
      inserted: 0,
      updated: 1,
      retired: 0,
    });
    const [update] = (await changesOf(bundleId)).filter(
      (change) => change.table_name === 'district_registrations',
    );
    expect(update?.before).toMatchObject({ registered: 5000, active: 4500 });
    expect((await storedRegistrations())[0]).toMatchObject({ registered: 5050, active: 4600 });
    await revertBundle(db, bundleId, THIRD);
    expect(await storedRegistrations()).toEqual(before);
  });

  it('a registration naming no district of the bundle rejects it', async () => {
    const db = getTestDb();
    const stray = registration('tiger:county:99999', '2026-11-03', 'eavs', 100, null);
    const { result } = await loadFixture(db, input(0, registrationBundle([stray])), { now: NOW });
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.find((gate) => gate.name === 'references')?.passed).toBe(false);
    expect(await count('district_registrations')).toBe(0);
  });

  it('a registration counting more active than registered voters rejects the bundle', async () => {
    const db = getTestDb();
    const wrong = registration(ZZ_DISTRICTS.alder, '2026-11-03', 'eavs', 100, 101);
    const { result } = await loadFixture(db, input(0, registrationBundle([wrong])), { now: NOW });
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.find((gate) => gate.name === 'schema_valid')?.passed).toBe(false);
    expect(await count('district_registrations')).toBe(0);
  });
});

// The body page and contact page of an office (D-1017): fixture rows only; the host and the link
// texts are made up.
const BODY_PAGE_URL = 'https://fixture-county.example.test/board-of-supervisors';
const CONTACT_URL = 'https://fixture-county.example.test/board-of-supervisors/contact';
const BODY_PAGE_PROOF = {
  source_url: 'https://fixture-county.example.test/government',
  quote: 'Board of Supervisors',
  confidence: 'medium',
  checked_at: '2027-01-15T00:00:00.000Z',
};
const CONTACT_PROOF = { ...BODY_PAGE_PROOF, quote: 'Contact the Board' };

type BodyPages = {
  body_page_url: string | null;
  contact_url: string | null;
  field_meta: Record<string, unknown>;
};

async function bodyPagesOf(slug: string): Promise<BodyPages> {
  return only(
    await query<BodyPages>(
      sql`select body_page_url, contact_url, field_meta from offices where slug = ${slug}`,
    ),
  );
}

/** Office 1 of `files`. */
function firstOffice(files: FixtureRows): Record<string, unknown> {
  const first = rowsOf(files, 'offices').find((row) => row.source_key === officeSlug(1));
  if (first === undefined) {
    throw new Error('No office 1.');
  }
  return first;
}

/** The ZZ bundle with office 1's body page at `pageUrl` and its contact page, each with its proof. */
function bodyPagesBundle(pageUrl: string): FixtureRows {
  const files = zzBundle({ today: TODAY });
  const first = firstOffice(files);
  first.body_page_url = pageUrl;
  first.contact_url = CONTACT_URL;
  first.field_meta = { body_page_url: BODY_PAGE_PROOF, contact_url: CONTACT_PROOF };
  return files;
}

describe('loadBundle with body pages', () => {
  it('an office with its body page and contact page loads both with their proof', async () => {
    const db = getTestDb();
    const { result } = await loadFixture(db, input(0, bodyPagesBundle(BODY_PAGE_URL)), {
      now: NOW,
    });
    expect(result.status).toBe('loaded');
    expect(await bodyPagesOf(officeSlug(1))).toEqual({
      body_page_url: BODY_PAGE_URL,
      contact_url: CONTACT_URL,
      field_meta: { body_page_url: BODY_PAGE_PROOF, contact_url: CONTACT_PROOF },
    });
    expect(await bodyPagesOf(officeSlug(2))).toMatchObject({
      body_page_url: null,
      contact_url: null,
    });
    // The same rows again write nothing.
    const again = await loadFixture(db, input(1, bodyPagesBundle(BODY_PAGE_URL)), { now: LATER });
    expect(again.result.status).toBe('loaded');
    expect(await changesOf(again.bundleId)).toEqual([]);
  });

  it('a moved body page is updated, recorded and reverted', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, bodyPagesBundle(BODY_PAGE_URL)), { now: NOW });
    const moved = `${BODY_PAGE_URL}-and-commissioners`;
    const { bundleId, result } = await loadFixture(db, input(1, bodyPagesBundle(moved)), {
      now: LATER,
    });
    expect(result.status).toBe('loaded');
    expect((await bodyPagesOf(officeSlug(1))).body_page_url).toBe(moved);
    const updates = (await changesOf(bundleId)).filter((change) => change.table_name === 'offices');
    expect(updates).toHaveLength(1);
    // The contact link did not change, so it is not recorded.
    expect(updates[0]?.before).toMatchObject({ body_page_url: BODY_PAGE_URL });
    expect(updates[0]?.before).not.toHaveProperty('contact_url');

    await revertBundle(db, bundleId, THIRD);
    expect((await bodyPagesOf(officeSlug(1))).body_page_url).toBe(BODY_PAGE_URL);
  });

  it('an office of an earlier revision loads with neither link', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    for (const row of rowsOf(files, 'offices')) {
      expect('body_page_url' in row || 'contact_url' in row).toBe(false);
    }
    const { result } = await loadFixture(db, input(0, files), { now: NOW });
    expect(result.status).toBe('loaded');
    const [row] = await query<{ n: number; total: number }>(
      sql`select count(*) filter (where body_page_url is null and contact_url is null)::int as n,
                 count(*)::int as total
          from offices`,
    );
    expect(row?.total).toBeGreaterThan(0);
    expect(row?.n).toBe(row?.total);
  });

  it('a link with no proof, over http or holding an email address rejects the bundle', async () => {
    const db = getTestDb();
    const cases: ((row: Record<string, unknown>) => void)[] = [
      (row) => {
        row.field_meta = { contact_url: CONTACT_PROOF };
      },
      (row) => {
        row.body_page_url = 'http://fixture-county.example.test/board-of-supervisors';
      },
      (row) => {
        row.contact_url = 'https://fixture-county.example.test/contact?to=clerk@example.test';
      },
    ];
    for (const [index, change] of cases.entries()) {
      const files = bodyPagesBundle(BODY_PAGE_URL);
      change(firstOffice(files));
      const { result } = await loadFixture(db, input(index, files), { now: NOW });
      expect(result.status, `case ${String(index)}`).toBe('rejected');
      expect(result.stats.gates.find((gate) => gate.name === 'schema_valid')?.passed).toBe(false);
      expect(await count('offices')).toBe(0);
    }
  });
});

// The full-time equivalent employment of a government (Census ASPEP): fixture rows only; the
// count, the line and the link are made up.
const EMPLOYEES_PROOF = {
  source_url: 'https://www2.census.example.test/apes/2018_individual_unit_files.zip',
  quote:
    '99100100100000   000       288 R     1337894 R        16 R        9389 R       846 R       293',
  confidence: 'medium',
  checked_at: '2027-01-15T00:00:00.000Z',
};

type Employees = {
  government_employees_fte: number | null;
  government_employees_year: number | null;
  field_meta: Record<string, unknown>;
};

async function employeesOf(name: string): Promise<Employees> {
  return only(
    await query<Employees>(
      sql`select government_employees_fte, government_employees_year, field_meta
          from jurisdictions where name = ${name}`,
    ),
  );
}

function alderOf(files: FixtureRows): Record<string, unknown> {
  const alder = rowsOf(files, 'jurisdictions').find((row) => row.name === 'Fixture Alder County');
  if (alder === undefined) {
    throw new Error('No Alder County.');
  }
  return alder;
}

/** The ZZ bundle with Alder County's full-time equivalent employment at `fte`, with its proof. */
function employeesBundle(fte: number): FixtureRows {
  const files = zzBundle({ today: TODAY });
  const alder = alderOf(files);
  alder.government_employees_fte = fte;
  alder.government_employees_year = 2018;
  alder.field_meta = {
    ...(alder.field_meta as Record<string, unknown>),
    government_employees_fte: EMPLOYEES_PROOF,
  };
  return files;
}

describe('loadBundle with government employment', () => {
  it('a jurisdiction loads its full-time equivalent employment, its year and its proof', async () => {
    const db = getTestDb();
    const { result } = await loadFixture(db, input(0, employeesBundle(293)), { now: NOW });
    expect(result.status).toBe('loaded');
    expect(await employeesOf('Fixture Alder County')).toMatchObject({
      government_employees_fte: 293,
      government_employees_year: 2018,
      field_meta: { government_employees_fte: EMPLOYEES_PROOF },
    });
    // A row of an earlier revision has neither field and loads null.
    expect(await employeesOf('Fixture Birch County')).toMatchObject({
      government_employees_fte: null,
      government_employees_year: null,
    });
    const again = await loadFixture(db, input(1, employeesBundle(293)), { now: LATER });
    expect(again.result.status).toBe('loaded');
    expect(await changesOf(again.bundleId)).toEqual([]);
  });

  it('a changed count is updated, recorded and reverted', async () => {
    const db = getTestDb();
    await loadFixture(db, input(0, employeesBundle(293)), { now: NOW });
    const { bundleId, result } = await loadFixture(db, input(1, employeesBundle(301)), {
      now: LATER,
    });
    expect(result.status).toBe('loaded');
    expect((await employeesOf('Fixture Alder County')).government_employees_fte).toBe(301);
    const updates = (await changesOf(bundleId)).filter(
      (change) => change.table_name === 'jurisdictions',
    );
    expect(updates).toHaveLength(1);
    // The year did not change, so it is not recorded.
    expect(updates[0]?.before).toMatchObject({ government_employees_fte: 293 });
    expect(updates[0]?.before).not.toHaveProperty('government_employees_year');
    await revertBundle(db, bundleId, THIRD);
    expect((await employeesOf('Fixture Alder County')).government_employees_fte).toBe(293);
  });

  it('a count without its year or its proof rejects the bundle', async () => {
    const db = getTestDb();
    const cases: ((row: Record<string, unknown>) => void)[] = [
      (row) => {
        row.government_employees_year = null;
      },
      (row) => {
        row.field_meta = {};
      },
      (row) => {
        row.government_employees_fte = -3;
      },
    ];
    for (const [index, change] of cases.entries()) {
      const files = employeesBundle(293);
      change(alderOf(files));
      const { result } = await loadFixture(db, input(index, files), { now: NOW });
      expect(result.status, `case ${String(index)}`).toBe('rejected');
      expect(result.stats.gates.find((gate) => gate.name === 'schema_valid')?.passed).toBe(false);
      expect(await count('jurisdictions')).toBe(0);
    }
  });
});

describe('loadBundle and the body-level record count', () => {
  async function recordActivityOf(slug: string): Promise<number | null> {
    return only(
      await query<{ record_activity: number | null }>(
        sql`select record_activity from offices where slug = ${slug}`,
      ),
    ).record_activity;
  }

  it('an office row with no record_activity loads it as null and leaves changed_at alone', async () => {
    const db = getTestDb();
    const first = await loadFixture(db, input(0), { now: NOW });
    expect(first.result.status).toBe('loaded');
    expect(await recordActivityOf(officeSlug(1))).toBeNull();
    // A count the bundle no longer carries is not kept: the column is loaded as stored.
    await db.execute(sql`update offices set record_activity = 7 where slug = ${officeSlug(1)}`);
    const { bundleId, result } = await loadFixture(db, input(1), { now: LATER });
    expect(result.status).toBe('loaded');
    expect(await recordActivityOf(officeSlug(1))).toBeNull();
    const updates = (await changesOf(bundleId)).filter((change) => change.table_name === 'offices');
    expect(updates).toHaveLength(1);
    expect(updates[0]?.before).toMatchObject({ record_activity: 7 });
    expect((await office(officeSlug(1))).changed_at).toBe(NOW.toISOString());
  });
});
