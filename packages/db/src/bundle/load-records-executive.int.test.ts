import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { civicId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { fixtureEnqueue, getTestDb, insertOffice, insertOfficeholder } from '../testing/index.ts';
import {
  FIXTURE_MEASURE_PART,
  baseRecordsRows,
  executiveBillRow,
  executiveOrderRow,
  measureKeyOf,
  withRecordsChange,
} from './__fixtures__/records/build.ts';
import type { RecordsFixtureRows } from './__fixtures__/records/build.ts';
import {
  firstFailedGate,
  insertRecordsWorld,
  loadRecordsFixture,
} from './__fixtures__/records/world.ts';
import type { InsertedRecordsWorld, RecordsLoadInput } from './__fixtures__/records/world.ts';

// T-executive_actions through the records loader: scope parts loaded, a removed row deleted, the
// measure resolved only when it is in the records data, and a lower revision touching nothing.

let db: Db;
let dir: string;
let world: InsertedRecordsWorld;
let enqueue: Enqueue;
let governor: { id: string; slug: string };
let president: { id: string; slug: string };

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'records-executive-'));
  world = await insertRecordsWorld(db);
  enqueue = await fixtureEnqueue();
  governor = await insertOffice(db);
  president = await insertOffice(db);
  await insertOfficeholder(db, {
    officeId: governor.id,
    personId: world.personAId,
    since: '2023-01-01',
    until: null,
  });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

let minute = 0;
function nextVersion(): string {
  minute += 1;
  return `20260601T12${String(minute % 60).padStart(2, '0')}${String(Math.floor(minute / 60) % 60).padStart(2, '0')}Z-records`;
}

async function load(input: RecordsLoadInput) {
  return loadRecordsFixture(
    db,
    dir,
    { ...input, options: { version: nextVersion(), ...input.options } },
    { enqueue },
  );
}

async function expectLoaded(input: RecordsLoadInput) {
  const loaded = await load(input);
  expect(firstFailedGate(loaded.result)).toBeNull();
  expect(loaded.result.status).toBe('loaded');
  return loaded.result;
}

type Stored = {
  source_key: string;
  scope: string;
  office_id: string;
  person_id: string | null;
  holder_basis: string | null;
  measure_id: string | null;
  title: string;
};

async function stored(): Promise<Stored[]> {
  return db.execute<Stored>(
    sql`select source_key, scope, office_id, person_id, holder_basis, measure_id, title
        from executive_actions order by source_key`,
    'objects',
  );
}

/** The base rows with the given executive actions. */
function withActions(
  actions: NonNullable<RecordsFixtureRows['executive_actions']>,
): RecordsFixtureRows {
  return withRecordsChange(world, (rows) => {
    rows.executive_actions = actions;
  });
}

const zzSigned = () => ({
  part: FIXTURE_MEASURE_PART,
  row: executiveBillRow({
    officeKey: governor.slug,
    personKey: world.personA,
    measureKey: measureKeyOf(1),
  }),
});
const zzOrder = (number: string) => ({
  part: FIXTURE_MEASURE_PART,
  row: executiveOrderRow({ officeKey: governor.slug, personKey: world.personA, number }),
});
const usOrder = (number: string) => ({
  part: 'US',
  row: executiveOrderRow({ scope: 'US', officeKey: president.slug, number }),
});

describe('loadRecordsExecutive', () => {
  it('two scopes load, each row tied to its office, its holder and its staged measure', async () => {
    const result = await expectLoaded({ rows: withActions([zzSigned(), usOrder('14000')]) });
    expect(result.stats.counts.executive_actions).toEqual({
      rows: 2,
      inserted: 2,
      updated: 0,
      retired: 0,
    });
    expect(result.stats.parts_loaded).toEqual(
      expect.arrayContaining(['executive_actions/US', 'executive_actions/ZZ']),
    );
    const rows = await stored();
    expect(rows).toEqual([
      {
        source_key: 'exec:US:executive_order:14000',
        scope: 'US',
        office_id: president.id,
        person_id: null,
        holder_basis: null,
        measure_id: null,
        title: 'Fixture order 14000',
      },
      {
        source_key: `exec:ZZ:bill_signed:${measureKeyOf(1)}`,
        scope: 'ZZ',
        office_id: governor.id,
        person_id: world.personAId,
        holder_basis: 'term_dates',
        measure_id: civicId('measures', measureKeyOf(1)),
        title: 'Fixture bill',
      },
    ]);
    const [id] = await db.execute<{ id: string }>(
      sql`select id from executive_actions where scope = 'US'`,
      'objects',
    );
    expect(id?.id).toBe(civicId('executive_actions', 'exec:US:executive_order:14000'));
  });

  it('measure_id is null when the measure is not in the records data', async () => {
    const missing = 'congress:119:hr:9001';
    await expectLoaded({
      rows: withActions([
        {
          part: 'US',
          row: executiveBillRow({ scope: 'US', officeKey: president.slug, measureKey: missing }),
        },
      ]),
    });
    expect((await stored()).map((row) => [row.source_key, row.measure_id])).toEqual([
      [`exec:US:bill_signed:${missing}`, null],
    ]);
  });

  it('a reload drops a removed row of a reloaded scope and keeps a skipped scope', async () => {
    await expectLoaded({ rows: withActions([zzOrder('1'), zzOrder('2'), usOrder('14000')]) });
    expect(await stored()).toHaveLength(3);
    const result = await expectLoaded({ rows: withActions([zzOrder('1'), usOrder('14000')]) });
    expect(result.stats.counts.executive_actions).toEqual({
      rows: 1,
      inserted: 0,
      updated: 0,
      retired: 1,
    });
    expect(result.stats.parts_loaded).not.toContain('executive_actions/US');
    expect((await stored()).map((row) => row.source_key)).toEqual([
      'exec:US:executive_order:14000',
      'exec:ZZ:executive_order:1',
    ]);
  });

  it('a changed title updates the row in place', async () => {
    await expectLoaded({ rows: withActions([zzOrder('1')]) });
    const changed = zzOrder('1');
    changed.row.title = 'Fixture order 1, as corrected';
    const result = await expectLoaded({ rows: withActions([changed]) });
    expect(result.stats.counts.executive_actions).toEqual({
      rows: 1,
      inserted: 0,
      updated: 1,
      retired: 0,
    });
    expect((await stored()).map((row) => row.title)).toEqual(['Fixture order 1, as corrected']);
  });

  it('a lower-revision bundle leaves the table untouched', async () => {
    await expectLoaded({ rows: withActions([zzSigned(), usOrder('14000')]) });
    const before = await stored();
    const result = await expectLoaded({
      rows: baseRecordsRows(world),
      options: { schemaRevision: 17 },
    });
    expect(result.stats.counts.executive_actions).toEqual({
      rows: 0,
      inserted: 0,
      updated: 0,
      retired: 0,
    });
    expect(await stored()).toEqual(before);
  });
});
