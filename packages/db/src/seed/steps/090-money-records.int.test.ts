import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '@citizenrun/shared';
import { Table, getTableName, is, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ISSUE_IDS } from '@citizenrun/shared';
import {
  baseMoneyRows,
  buildMoneyFixture,
  replaceRow,
  topicBundle,
  writeMoneyFixture,
} from '../../bundle/__fixtures__/money/build.ts';
import {
  MONEY_LIVE_TABLES,
  MONEY_LOAD_NOW,
  insertMoneyWorld,
} from '../../bundle/__fixtures__/money/world.ts';
import {
  baseRecordsRows,
  buildRecordsFixture,
  corruptFile as corruptRecordsFile,
  writeRecordsFixture,
} from '../../bundle/__fixtures__/records/build.ts';
import { insertRecordsWorld } from '../../bundle/__fixtures__/records/world.ts';
import type { InsertedMoneyWorld } from '../../bundle/__fixtures__/money/world.ts';
import type { Db } from '../../client.ts';
import * as recordsSchema from '../../schema/records.ts';
import type { Enqueue } from '../../queue/enqueue.ts';
import {
  captureLogs,
  fixtureEnqueue,
  getTestBucket,
  getTestDb,
  insertOfficeholder,
  insertUser,
} from '../../testing/index.ts';
import { runSeed } from '../index.ts';
import { SEED_USER_IDS, seedId } from '../ids.ts';
import { step as sanity } from './000-sanity.ts';
import { step as users } from './010-users.ts';
import {
  MONEY_SAMPLE_MANIFEST,
  RECORDS_SAMPLE_MANIFEST,
  seedMoneyRecords,
  step,
} from './090-money-records.ts';

// TEST-seed-sample-bundle, TEST-seed-runner: seed step 090-money-records.

const SAMPLE_VERSION = 'sample-20261116T120000Z-money';
const RECORDS_VERSION = 'sample-20261116T120000Z-records';
/** Every table of schema/records.ts but record_scope_rules, which its migration fills. */
const RECORD_TABLES = (Object.values(recordsSchema) as unknown[]) // the module's exports, tables and others
  .filter((value): value is Table => is(value, Table))
  .map((table) => getTableName(table))
  .filter((name) => name !== 'record_scope_rules')
  .sort();
// A Monday: five business days later is the next Monday at the same time of day.
const ANCHOR = MONEY_LOAD_NOW;
const LATER = new Date(ANCHOR.getTime() + 3_600_000);

let db: Db;
let dir: string;
let enqueue: Enqueue;

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'seed-money-'));
  enqueue = await fixtureEnqueue();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function count(table: string, where = sql``): Promise<number> {
  const [row] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from ${sql.identifier(table)} ${where}`,
    'objects',
  );
  return row?.n ?? -1;
}

async function flagOn(key: string): Promise<boolean | null> {
  const [row] = await db.execute<{ enabled: boolean }>(
    sql`select enabled from app_flags where key = ${key}`,
    'objects',
  );
  return row?.enabled ?? null;
}

async function fundingOn(): Promise<boolean | null> {
  return flagOn('funding_on');
}

/** The paths of a run with neither folder, or with the folders given. */
function paths(folders: { money?: string; records?: string } = {}) {
  return {
    moneyManifestPath: folders.money ?? join(dir, 'missing', 'manifest.json'),
    recordsManifestPath: folders.records ?? join(dir, 'missing-records', 'manifest.json'),
    enqueue,
  };
}

/** The record tables that hold a row, with their counts. */
async function recordRows(): Promise<Record<string, number>> {
  const found: Record<string, number> = {};
  for (const table of RECORD_TABLES) {
    const n = await count(table);
    if (n !== 0) {
      found[table] = n;
    }
  }
  return found;
}

/** Every money table's row count, the bundle rows and the dispute rows included. */
async function moneyCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of [...MONEY_LIVE_TABLES, 'data_bundles']) {
    counts[table] = await count(table);
  }
  return counts;
}

/** The seed users the step names: seed_user_01 and seed_admin, by step 010's ids. */
async function insertSeedUsers(): Promise<void> {
  await insertUser(db, { id: SEED_USER_IDS['01'] });
  await insertUser(db, { id: SEED_USER_IDS.admin });
}

/** Writes the base rows of the fixture world as the sample folder; returns the world and the manifest path. */
async function writeSampleWorld(): Promise<{ world: InsertedMoneyWorld; path: string }> {
  await insertSeedUsers();
  const world = await insertMoneyWorld(db);
  const path = await writeMoneyFixture(
    buildMoneyFixture(baseMoneyRows(world), { version: SAMPLE_VERSION }),
    dir,
  );
  return { world, path };
}

/** Writes the base rows of the fixture world as the sample folder and returns its manifest path. */
async function writeSample(): Promise<string> {
  return (await writeSampleWorld()).path;
}

/** The seeded report's person, due instant and election window. */
async function seededClock(): Promise<
  { person_id: string | null; due_at: string; election_window: boolean }[]
> {
  return db.execute<{ person_id: string | null; due_at: string; election_window: boolean }>(
    sql`select person_id, to_char(due_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as due_at,
               election_window
        from record_reports`,
    'objects',
  );
}

type Receipt = {
  id: string;
  source_key: string;
  source_url: string;
  amount_net_cents: number;
  count: number | null;
};

/** The first two receipts that are not small groups, by key. */
async function firstTwoReceipts(): Promise<Receipt[]> {
  return db.execute<Receipt>(
    sql`select id, source_key, source_url, amount_net_cents::float8 as amount_net_cents, count
        from money_receipts where not small_group
        order by source_key collate "C" limit 2`,
    'objects',
  );
}

describe('seed step 090-money-records', () => {
  it('loads nothing without the folders', async () => {
    await insertSeedUsers();
    await db.execute(sql`update app_flags set enabled = false where key = 'funding_on'`);
    const before = await moneyCounts();
    const result = await seedMoneyRecords(db, ANCHOR, paths());
    expect(result).toEqual({ loaded: false, recordsLoaded: false });
    expect(await moneyCounts()).toEqual(before);
    for (const [table, rows] of Object.entries(await moneyCounts())) {
      expect(rows, table).toBe(0);
    }
    expect(await fundingOn()).toBe(false);
    expect(await flagOn('lobbying_on')).toBe(false);
  });

  it('the step logs its skip while no sample folder is committed', async () => {
    expect(existsSync(MONEY_SAMPLE_MANIFEST)).toBe(false);
    expect(existsSync(RECORDS_SAMPLE_MANIFEST)).toBe(false);
    await insertSeedUsers();
    await db.execute(sql`update app_flags set enabled = false where key = 'funding_on'`);
    const media = await getTestBucket('media');
    await db.transaction(async (tx) => {
      await step.run(tx, {
        anchor: ANCHOR,
        media,
        enqueue,
        log: createLogger({ service: 'api', level: 'info', sink: captureLogs().sink }),
      });
    });
    const skipped = captureLogs().lines.filter(
      (line) => line.parsed.event === 'seed.money_records_skipped',
    );
    expect(skipped.map((line) => line.parsed.level)).toEqual(['info']);
    expect(await fundingOn()).toBe(false);
    expect(await flagOn('lobbying_on')).toBe(false);
    expect(await count('data_bundles')).toBe(0);
  });

  it('loads a folder and switches Funding on', async () => {
    const path = await writeSample();
    const result = await seedMoneyRecords(db, ANCHOR, paths({ money: path }));
    expect(result).toEqual({ loaded: true, recordsLoaded: false });

    const [bundle] = await db.execute<{ kind: string; status: string }>(
      sql`select kind, status from data_bundles where version = ${SAMPLE_VERSION}`,
      'objects',
    );
    expect(bundle).toEqual({ kind: 'money', status: 'loaded' });

    const [first, second] = await firstTwoReceipts();
    if (first === undefined || second === undefined) {
      throw new Error('The sample holds fewer than two receipts that are not small groups.');
    }
    const reports = await db.execute<{
      id: string;
      reporter_id: string;
      channel: string;
      target_type: string;
      target_id: string;
      target_key: string;
      source_url: string;
      source_host: string;
      reason: string;
      status: string;
      due_ms: number;
    }>(
      sql`select id, reporter_id, channel, target_type, target_id, target_key, source_url, source_host,
                 reason, status, (extract(epoch from due_at) * 1000)::float8 as due_ms
          from record_reports`,
      'objects',
    );
    expect(reports).toEqual([
      {
        id: seedId('record_report', 1, ANCHOR),
        reporter_id: SEED_USER_IDS['01'],
        channel: 'app',
        target_type: 'money_row',
        target_id: first.id,
        target_key: first.source_key,
        source_url: first.source_url,
        source_host: new URL(first.source_url).hostname,
        reason: 'wrong_value',
        status: 'open',
        // Five business days from a Monday noon UTC: the next Monday, same New York time.
        due_ms: Date.parse('2026-06-08T12:00:00.000Z'),
      },
    ]);
    const holds = await db.execute<{
      report_id: string;
      target_key: string;
      status: string;
      placed_by: string;
    }>(sql`select report_id, target_key, status, placed_by from record_holds`, 'objects');
    expect(holds).toEqual([
      {
        report_id: seedId('record_report', 1, ANCHOR),
        target_key: first.source_key,
        status: 'active',
        placed_by: 'report',
      },
    ]);
    const overrides = await db.execute<{
      created_by: string;
      target_key: string;
      action: string;
      value: unknown;
      source_url: string;
      status: string;
      report_id: string | null;
    }>(
      sql`select created_by, target_key, action, value, source_url, status, report_id
          from record_overrides`,
      'objects',
    );
    expect(overrides).toEqual([
      {
        created_by: SEED_USER_IDS.admin,
        target_key: second.source_key,
        action: 'set',
        // The row's own figures: nothing invented, the page unchanged.
        value: {
          target_type: 'money_row',
          action: 'set',
          amount_net_cents: second.amount_net_cents,
          count: second.count,
        },
        source_url: second.source_url,
        status: 'active',
        report_id: null,
      },
    ]);
    expect(await fundingOn()).toBe(true);
    expect(await flagOn('lobbying_on')).toBe(true);
  });

  it('runs twice and keeps one copy', async () => {
    const path = await writeSample();
    await seedMoneyRecords(db, ANCHOR, paths({ money: path }));
    const first = await moneyCounts();
    await seedMoneyRecords(db, LATER, paths({ money: path }));
    expect(await moneyCounts()).toEqual(first);
    expect(await count('record_reports')).toBe(1);
    expect(await count('record_holds')).toBe(1);
    expect(await count('record_overrides')).toBe(1);
    const [report] = await db.execute<{ id: string }>(
      sql`select id from record_reports`,
      'objects',
    );
    expect(report?.id).toBe(seedId('record_report', 1, LATER));
    expect(await fundingOn()).toBe(true);
    expect(await flagOn('lobbying_on')).toBe(true);
  });
  it('the record switches are on for the seeded stack', async () => {
    const media = await getTestBucket('media');
    await runSeed(db, {
      appEnv: 'local',
      allowStaging: false,
      now: ANCHOR,
      media,
      enqueue,
      log: createLogger({ service: 'api', level: 'error', sink: () => undefined }),
      steps: [sanity, users, step],
    });
    expect(await flagOn('records_on')).toBe(true);
    expect(await flagOn('topic_lines_on')).toBe(true);
    const rules = await db.execute<{
      scope: string;
      lists: string;
      directions: string;
      updated_by: string | null;
    }>(
      sql`select scope, lists, directions, updated_by from record_scope_rules order by scope`,
      'objects',
    );
    expect(rules).toHaveLength(57);
    expect(rules.filter((rule) => rule.lists !== 'on')).toEqual([]);
    const on = rules.filter((rule) => rule.directions === 'on');
    expect(on.map((rule) => rule.scope)).toEqual(['NC', 'US', 'WA']);
    expect(on.map((rule) => rule.updated_by)).toEqual([
      SEED_USER_IDS.admin,
      SEED_USER_IDS.admin,
      SEED_USER_IDS.admin,
    ]);
    expect(rules.filter((rule) => rule.directions === 'off')).toHaveLength(54);
  });

  it('no records folder loads no record row', async () => {
    expect(existsSync(RECORDS_SAMPLE_MANIFEST)).toBe(false);
    await insertSeedUsers();
    // The money folder at the money kind's first revision still loads under this loader.
    const world = await insertMoneyWorld(db);
    const money = await writeMoneyFixture(
      buildMoneyFixture(baseMoneyRows(world), { version: SAMPLE_VERSION }),
      dir,
    );
    const result = await seedMoneyRecords(db, ANCHOR, {
      ...paths({ money }),
      recordsManifestPath: RECORDS_SAMPLE_MANIFEST,
    });
    expect(result).toEqual({ loaded: true, recordsLoaded: false });
    expect(RECORD_TABLES).toHaveLength(15);
    expect(await recordRows()).toEqual({});
    expect(await count('record_scope_rules')).toBe(57);
    expect(await count('data_bundles', sql`where kind = 'records'`)).toBe(0);
    const [bundle] = await db.execute<{ status: string }>(
      sql`select status from data_bundles where version = ${SAMPLE_VERSION}`,
      'objects',
    );
    expect(bundle?.status).toBe('loaded');
  });

  it('a records folder loads through every gate', async () => {
    await insertSeedUsers();
    const world = await insertRecordsWorld(db);
    const path = await writeRecordsFixture(
      buildRecordsFixture(baseRecordsRows(world), { version: RECORDS_VERSION }),
      dir,
    );
    const first = await seedMoneyRecords(db, ANCHOR, paths({ records: path }));
    expect(first).toEqual({ loaded: false, recordsLoaded: true });
    const bundles = await db.execute<{ kind: string; status: string; loaded_at: string }>(
      sql`select kind, status, loaded_at::text from data_bundles where version = ${RECORDS_VERSION}`,
      'objects',
    );
    expect(bundles.map(({ kind, status }) => ({ kind, status }))).toEqual([
      { kind: 'records', status: 'loaded' },
    ]);
    expect(await count('position_claims')).toBe(2);
    expect(await count('position_claim_evidence')).toBe(10);
    const loaded = await recordRows();

    const again = await seedMoneyRecords(db, LATER, paths({ records: path }));
    expect(again).toEqual({ loaded: false, recordsLoaded: false });
    expect(await recordRows()).toEqual(loaded);
    const after = await db.execute<{ status: string; loaded_at: string }>(
      sql`select status, loaded_at::text from data_bundles where kind = 'records'`,
      'objects',
    );
    expect(after).toEqual([{ status: 'loaded', loaded_at: bundles[0]?.loaded_at }]);
  });

  it('a failing records folder fails the seed', async () => {
    await insertSeedUsers();
    const world = await insertRecordsWorld(db);
    const fx = buildRecordsFixture(baseRecordsRows(world), { version: RECORDS_VERSION });
    const path = await writeRecordsFixture(corruptRecordsFile(fx, 'record_bodies', ''), dir);
    await expect(seedMoneyRecords(db, ANCHOR, paths({ records: path }))).rejects.toThrow(
      'checksums',
    );
    expect(await recordRows()).toEqual({});
  });

  // The sample at the topic revision, as the builder writes it: every list approved with its queue
  // closed, one committee listed by its name, topic lines live, the pipeline's money_gate_10 carried.
  async function writeTopicSample(): Promise<string> {
    await insertSeedUsers();
    const world = await insertMoneyWorld(db);
    const { rows, options } = topicBundle(world, (r) => {
      replaceRow(r, 'money_scopes', 'federal', (row) => ({ ...row, topic_lines_live: true }));
    });
    return writeMoneyFixture(buildMoneyFixture(rows, { ...options, version: SAMPLE_VERSION }), dir);
  }

  it('loads the topic-revision money sample with its topic tables', async () => {
    const money = await writeTopicSample();
    const result = await seedMoneyRecords(db, ANCHOR, paths({ money }));
    expect(result).toEqual({ loaded: true, recordsLoaded: false });
    const bundles = await db.execute<{
      kind: string;
      version: string;
      status: string;
      gates: { name: string; passed: boolean }[];
    }>(sql`select kind, version, status, stats -> 'gates' as gates from data_bundles`, 'objects');
    expect(bundles.map(({ kind, version, status }) => ({ kind, version, status }))).toEqual([
      { kind: 'money', version: SAMPLE_VERSION, status: 'loaded' },
    ]);
    // Every gate recorded passed, money_gate_10 and money_gate_11 among them.
    const gates = bundles[0]?.gates ?? [];
    expect(gates.filter((gate) => !gate.passed)).toEqual([]);
    expect(gates.map((gate) => gate.name)).toEqual(
      expect.arrayContaining(['money_gate_10', 'money_gate_11']),
    );
    expect(await count('issue_money_lists')).toBe(ISSUE_IDS.length);
    expect(await count('issue_money_lists', sql`where approved_on is null`)).toBe(0);
    expect(await count('entity_topic_links', sql`where status = 'listed'`)).toBe(1);
    const [scope] = await db.execute<{ topic_lines_live: boolean }>(
      sql`select topic_lines_live from money_scopes where scope = 'federal'`,
      'objects',
    );
    expect(scope?.topic_lines_live).toBe(true);
  });

  it('topic lines are on for the seeded stack', async () => {
    const money = await writeTopicSample();
    expect(await flagOn('topic_lines_on')).toBe(false);
    await seedMoneyRecords(db, ANCHOR, paths({ money }));
    expect(await flagOn('topic_lines_on')).toBe(true);
    expect(await flagOn('records_on')).toBe(true);
    expect(await fundingOn()).toBe(true);
    expect(await flagOn('lobbying_on')).toBe(true);
  });

  it('without the records folder the step loads money alone', async () => {
    expect(existsSync(RECORDS_SAMPLE_MANIFEST)).toBe(false);
    const money = await writeTopicSample();
    const result = await seedMoneyRecords(db, ANCHOR, {
      ...paths({ money }),
      recordsManifestPath: RECORDS_SAMPLE_MANIFEST,
    });
    expect(result).toEqual({ loaded: true, recordsLoaded: false });
    expect(await count('data_bundles', sql`where kind = 'records'`)).toBe(0);
    expect(await count('record_bodies')).toBe(0);
    expect(await recordRows()).toEqual({});
    const [bundle] = await db.execute<{ status: string }>(
      sql`select status from data_bundles where version = ${SAMPLE_VERSION} and kind = 'money'`,
      'objects',
    );
    expect(bundle?.status).toBe('loaded');
  });

  // L-record-clock (12c 4.9) for the seeded report: weekdays and times of day are New York's.
  describe("the report's dispute clock", () => {
    it('a report whose person holds no office and runs for none is due in five business days', async () => {
      const { world, path } = await writeSampleWorld();
      // A Thursday, 33 days before the office's election, which is not A's.
      const anchor = new Date('2026-10-01T16:00:00.000Z');
      await seedMoneyRecords(db, anchor, paths({ money: path }));
      expect(await seededClock()).toEqual([
        {
          person_id: world.personAId,
          due_at: '2026-10-08T16:00:00.000Z',
          election_window: false,
        },
      ]);
    });

    it("an election of the person's office within 60 days makes the report due in two business days", async () => {
      const { world, path } = await writeSampleWorld();
      await insertOfficeholder(db, {
        personId: world.personAId,
        officeId: world.officeId,
        until: null,
      });
      const anchor = new Date('2026-10-01T16:00:00.000Z');
      await seedMoneyRecords(db, anchor, paths({ money: path }));
      expect(await seededClock()).toEqual([
        {
          person_id: world.personAId,
          // The next Monday, same New York time.
          due_at: '2026-10-05T16:00:00.000Z',
          election_window: true,
        },
      ]);
    });

    it('an election more than 60 days away leaves five business days', async () => {
      const { world, path } = await writeSampleWorld();
      await insertOfficeholder(db, {
        personId: world.personAId,
        officeId: world.officeId,
        until: null,
      });
      // A Monday, 155 days before the election.
      const anchor = new Date('2026-06-01T12:00:00.000Z');
      await seedMoneyRecords(db, anchor, paths({ money: path }));
      expect(await seededClock()).toEqual([
        {
          person_id: world.personAId,
          due_at: '2026-06-08T12:00:00.000Z',
          election_window: false,
        },
      ]);
    });
  });
});
