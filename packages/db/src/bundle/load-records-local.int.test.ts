import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { civicId } from '@citizenrun/shared';
import type { RecordsLoadFileName } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { fixtureEnqueue, getTestDb, insertJurisdiction, insertPerson } from '../testing/index.ts';
import {
  FIXTURE_LOCAL_BODY,
  LOCAL_MEASURES,
  addLocalBody,
  baseRecordsRows,
  localMeasureKeyOf,
  localRollCallKeyOf,
  removeRecordsRows,
  replaceRecordsRow,
  withRecordsChange,
} from './__fixtures__/records/build.ts';
import type { RecordsFixtureRows } from './__fixtures__/records/build.ts';
import {
  firstFailedGate,
  insertRecordsWorld,
  loadRecordsFixture,
  snapshotRecords,
  stagedCount,
} from './__fixtures__/records/world.ts';
import type { InsertedRecordsWorld } from './__fixtures__/records/world.ts';
import type { RecordsLoadResult } from './load-records.ts';

// PIPE-records-loader on a records bundle that carries a local body (12a section 1.3's
// `legistar:` keys) beside the state chambers: the council's body row, matters, versions, labels,
// votes, member votes and members stage and load through the same gates and the same hold; a
// malformed local key is still refused; and the state chambers' rows are what they are without it.

/** The tables a local body's rows load into. */
const LOCAL_TABLES = [
  'record_bodies',
  'measures',
  'measure_versions',
  'measure_labels',
  'roll_calls',
  'member_votes',
  'record_body_members',
] as const satisfies readonly RecordsLoadFileName[];

/** The unparted files every load stages. */
const UNPARTED = [
  'record_bodies/',
  'issue_families/',
  'person_quotes/',
  'label_changes/',
  'override_resolutions/',
  'record_report_resolutions/',
];
/** The local body's measure-part and body-part files. */
const LOCAL_PARTS = [
  'measures',
  'measure_versions',
  'measure_labels',
  'measure_sponsors',
  'roll_calls',
  'member_votes',
  'record_body_members',
  'position_claims',
  'member_attendance',
].map((file) => `${file}/${FIXTURE_LOCAL_BODY}`);

let db: Db;
let dir: string;
let world: InsertedRecordsWorld;
let enqueue: Enqueue;
let jurisdiction: { id: string; sourceKey: string };
let council: [{ id: string; sourceKey: string }, { id: string; sourceKey: string }];

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'records-local-'));
  world = await insertRecordsWorld(db);
  enqueue = await fixtureEnqueue();
  jurisdiction = await insertJurisdiction(db, { kind: 'city' });
  council = [await insertPerson(db), await insertPerson(db)];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

let minute = 0;
function nextVersion(): string {
  minute += 1;
  return `20260601T12${String(minute % 60).padStart(2, '0')}${String(Math.floor(minute / 60) % 60).padStart(2, '0')}Z-records`;
}

async function load(rows: RecordsFixtureRows, approved = false) {
  return loadRecordsFixture(
    db,
    dir,
    { rows, options: { version: nextVersion() } },
    { enqueue, approved },
  );
}

async function loaded(rows: RecordsFixtureRows, approved = false): Promise<RecordsLoadResult> {
  const { bundleId, result } = await load(rows, approved);
  expect(firstFailedGate(result)).toBeNull();
  expect(result.status).toBe('loaded');
  expect(await stagedCount(db, bundleId)).toBe(0);
  return result;
}

/** The base bundle with the fixture city's council, then `change`. */
function withLocalBody(change: (rows: RecordsFixtureRows) => void = () => undefined) {
  return withRecordsChange(world, (rows) => {
    addLocalBody(rows, {
      issueId: world.issueId,
      jurisdictionKey: jurisdiction.sourceKey,
      members: [council[0].sourceKey, council[1].sourceKey],
    });
    change(rows);
  });
}

async function keysOf(query: ReturnType<typeof sql>): Promise<string[]> {
  const rows = await db.execute<{ key: string }>(query, 'objects');
  return rows.map((row) => row.key);
}

describe('a records bundle with a local body', () => {
  it("loads the council's body, matters, versions, labels, votes, member votes and members", async () => {
    const rows = withLocalBody();
    const result = await loaded(rows);
    for (const table of LOCAL_TABLES) {
      expect(result.stats.counts[table]?.inserted, table).toBe(rows[table].length);
    }
    expect(
      [...(result.stats.parts_loaded ?? [])]
        .filter((key) => key.endsWith(`/${FIXTURE_LOCAL_BODY}`))
        .sort(),
    ).toEqual([...LOCAL_PARTS].sort());

    const [body] = await db.execute<{
      tier: string;
      jurisdiction_id: string | null;
      stage: string;
    }>(
      sql`select tier, jurisdiction_id, stage from record_bodies where source_key = ${FIXTURE_LOCAL_BODY}`,
      'objects',
    );
    expect(body).toEqual({ tier: 'local', jurisdiction_id: jurisdiction.id, stage: 'listed' });
    const bodyId = civicId('record_bodies', FIXTURE_LOCAL_BODY);
    expect(
      await keysOf(sql`select source_key as key from measures
                       where body_id = ${bodyId}::uuid and measure_type = 'local_matter' order by 1`),
    ).toEqual([1, 2].map(localMeasureKeyOf));
    expect(
      await keysOf(sql`select v.source_key as key from measure_versions v
                       join measures m on m.id = v.measure_id
                       where m.body_id = ${bodyId}::uuid order by 1`),
    ).toHaveLength(LOCAL_MEASURES);
    expect(
      await keysOf(sql`select l.source_key as key from measure_labels l
                       join measures m on m.id = l.measure_id
                       where m.body_id = ${bodyId}::uuid and l.method = 'tag_only' order by 1`),
    ).toHaveLength(LOCAL_MEASURES);
    expect(
      await keysOf(
        sql`select source_key as key from roll_calls where body_id = ${bodyId}::uuid order by 1`,
      ),
    ).toEqual([1, 2].map(localRollCallKeyOf));
    const votes = await db.execute<{ roll_call: string; person_id: string; option: string }>(
      sql`select r.source_key as roll_call, mv.person_id, mv.option
          from member_votes mv join roll_calls r on r.id = mv.roll_call_id
          where r.body_id = ${bodyId}::uuid order by 1, 3 desc`,
      'objects',
    );
    expect(votes).toEqual(
      [1, 2].flatMap((n) => [
        { roll_call: localRollCallKeyOf(n), person_id: council[0].id, option: 'yes' },
        { roll_call: localRollCallKeyOf(n), person_id: council[1].id, option: 'no' },
      ]),
    );
    const members = await db.execute<{ person_id: string }>(
      sql`select person_id from record_body_members where body_id = ${bodyId}::uuid order by 1`,
      'objects',
    );
    expect(members.map((row) => row.person_id)).toEqual([council[0].id, council[1].id].sort());
  });

  it("leaves the state chambers' rows as they load without it", async () => {
    await loaded(baseRecordsRows(world));
    const result = await loaded(withLocalBody());
    // The state parts are skipped by checksum; the unparted files stage again and change nothing.
    expect([...(result.stats.parts_loaded ?? [])].sort()).toEqual(
      [...UNPARTED, ...LOCAL_PARTS].sort(),
    );
    const rows = withLocalBody();
    for (const table of LOCAL_TABLES) {
      const local = rows[table].filter(
        (entry) => entry.part === FIXTURE_LOCAL_BODY || entry.row.source_key === FIXTURE_LOCAL_BODY,
      );
      expect(result.stats.counts[table], table).toMatchObject({
        inserted: local.length,
        updated: 0,
        retired: 0,
      });
    }
    for (const table of [
      'measure_sponsors',
      'position_claims',
      'person_quotes',
      'label_changes',
    ] as const) {
      expect(
        result.stats.counts[table] ?? { inserted: 0, updated: 0, retired: 0 },
        table,
      ).toMatchObject({
        inserted: 0,
        updated: 0,
        retired: 0,
      });
    }
  });

  it("a changed council vote reloads only the council's member votes", async () => {
    await loaded(withLocalBody());
    const key = `${localRollCallKeyOf(1)}|${council[1].sourceKey}`;
    const result = await loaded(
      withLocalBody((rows) => {
        replaceRecordsRow(rows, 'member_votes', key, (row) => ({ ...row, option: 'present' }));
      }),
    );
    expect([...(result.stats.parts_loaded ?? [])].sort()).toEqual(
      [...UNPARTED, `member_votes/${FIXTURE_LOCAL_BODY}`].sort(),
    );
    expect(result.stats.counts.member_votes).toMatchObject({ inserted: 0, updated: 1, retired: 0 });
    const [vote] = await db.execute<{ option: string }>(
      sql`select mv.option from member_votes mv join roll_calls r on r.id = mv.roll_call_id
          where r.source_key = ${localRollCallKeyOf(1)} and mv.person_id = ${council[1].id}::uuid`,
      'objects',
    );
    expect(vote?.option).toBe('present');
  });

  it("a fall in the council's roll calls holds the load like a chamber's, and approval loads", async () => {
    await loaded(withLocalBody());
    const before = await snapshotRecords(db);
    const fewer = withLocalBody((rows) => {
      removeRecordsRows(rows, 'roll_calls', (key) => key === localRollCallKeyOf(2));
      removeRecordsRows(
        rows,
        'member_votes',
        (_key, row) => row.roll_call_key === localRollCallKeyOf(2),
      );
    });
    const held = await load(fewer);
    expect(held.result.status).toBe('held');
    expect(held.result.stats.holds).toEqual([`records_gate_10:${FIXTURE_LOCAL_BODY}`]);
    expect(await snapshotRecords(db)).toEqual(before);
    expect(await stagedCount(db, held.bundleId)).toBe(0);
    const approved = await loaded(fewer, true);
    expect(approved.stats.counts.roll_calls?.retired).toBe(1);
    expect(approved.stats.counts.member_votes?.retired).toBe(2);
  });

  it('a malformed local key is refused at schema_valid and nothing loads', async () => {
    const before = await snapshotRecords(db);
    const person = council[0].sourceKey;
    const { bundleId, result } = await load(
      withLocalBody((rows) => {
        replaceRecordsRow(rows, 'member_votes', `${localRollCallKeyOf(1)}|${person}`, (row) => ({
          ...row,
          source_key: `${localRollCallKeyOf(1)}x|${person}`,
          roll_call_key: `${localRollCallKeyOf(1)}x`,
        }));
      }),
    );
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('schema_valid');
    expect(result.stats.gates.find((gate) => gate.name === 'schema_valid')?.detail).toBe(
      `1 failing rows: member_votes/${FIXTURE_LOCAL_BODY}:1`,
    );
    expect(await stagedCount(db, bundleId)).toBe(0);
    expect(await snapshotRecords(db)).toEqual(before);
  });
});
