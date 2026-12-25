import { gunzipSync } from 'node:zlib';
import {
  FEATURE_TABLES,
  captureStatements,
  clearMoneyTables,
  clearRecordTables,
  getTestDb,
  getTestObject,
  insertDataBundle,
  insertDeclaration,
  insertFollow,
  insertMoneySurfaceFixture,
  insertRecordSurfaceFixture,
  insertTileWorld,
  insertUser,
  listTestKeys,
  resetStorage,
  statementsNamingFeatureTables,
} from '@citizenrun/db/testing';
import type { MoneySurfaceFixture, RecordSurfaceFixture } from '@citizenrun/db/testing';
import type { JobName, JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { notifyEvent } from '../jobs/notify/event.ts';
import { scoreIssues } from '../jobs/score/issues.ts';
import { scoreOffices } from '../jobs/score/offices.ts';
import { tilesPrewarmJob } from '../jobs/tiles/prewarm.ts';
import type { JobDefinition } from '../jobs/types.ts';
import { runJob } from '../testing/job.ts';

// TEST-money-no-ranking and TEST-records-no-ranking, the worker paths (CTL-109, INV-73, INV-85, as
// D-948 reads them), which the API may not import. Only J-notify.event's two alert branches read a
// money or record table, through their marked readers (the last block); every other path here
// reads no table of the feature and writes the same with those tables emptied. A change that
// adds a reader to one of them replaces its case with one proving the reader applies the switch,
// the scope rules, the holds and the race rule. J-sitemap.build, J-suggestions.build and
// J-ml.export are built later, and J-notify.event's `new_candidacy` event with them; their cases
// join this file with them.

const NOW = '2027-03-02T15:00:00.000Z';
const RUN_TIMEOUT_MS = 180_000;

let fixture: MoneySurfaceFixture;

beforeEach(async () => {
  await resetStorage();
  fixture = await insertMoneySurfaceFixture(getTestDb());
});

async function runCaptured<N extends JobName>(
  job: JobDefinition<N>,
  payload: JobPayload<N>,
): Promise<string[]> {
  const { result, statements } = await captureStatements(() =>
    runJob(job, payload, { clock: new FakeClock(NOW) }),
  );
  expect(result.outcome, String(result.error)).toBe('completed');
  return statements;
}

/** The score columns J-score.offices writes, for every office, in id order. */
async function officeScores(): Promise<unknown[]> {
  return getTestDb().execute(
    sql`select id, scale, pivot, term_factor, ease, ease_inputs, ease_confidence, entrenched,
               decided_in, votes_to_win, votes_low, votes_high, votes_estimated, rank_base,
               next_election_id, next_filing_deadline
        from offices order by id`,
    'objects',
  );
}

async function officeIssues(): Promise<unknown[]> {
  return getTestDb().execute(
    sql`select office_id, issue_id, relevance from office_issues order by office_id, issue_id`,
    'objects',
  );
}

/** The notification rows' user, type, target and dedupe key, sorted. */
async function notificationRows(): Promise<string[]> {
  const rows = await getTestDb().execute<{ row: string }>(
    sql`select json_build_array(user_id, type, target, dedupe_key)::text as row from notifications`,
    'objects',
  );
  return rows.map((each) => each.row).sort();
}

/** Every tile object under `tiles/`, its version folder dropped, with its unzipped bytes. */
async function tileObjects(): Promise<Map<string, string>> {
  const objects = new Map<string, string>();
  for (const key of await listTestKeys('media', 'tiles/')) {
    const bytes = Buffer.from((await getTestObject('media', key)) ?? new Uint8Array());
    const plain = bytes.length === 0 ? bytes : gunzipSync(bytes);
    objects.set(key.split('/').slice(2).join('/'), plain.toString('base64'));
  }
  return objects;
}

/** Empties the feature's tables and the stored objects, so a second run starts from the same state. */
async function emptyFeature(): Promise<void> {
  await clearMoneyTables(getTestDb());
  await resetStorage();
}

/** The statements of J-score.offices' one admitted money read (CTL-109, D-949). */
const SCORE_MONEY_MARKER = '/* score-money */';

/** The feature statements other than J-score.offices' money read, and the feature tables that read names. */
function splitScoreMoney(statements: readonly string[]): { others: string[]; tables: string[] } {
  const named = statementsNamingFeatureTables(statements);
  const isMoney = (statement: string): boolean =>
    statement.trimStart().startsWith(SCORE_MONEY_MARKER);
  const tables = FEATURE_TABLES.filter((table) =>
    named
      .filter(isMoney)
      .some((statement) => new RegExp(`(?<![A-Za-z0-9_])${table}(?![A-Za-z0-9_])`).test(statement)),
  );
  return { others: named.filter((statement) => !isMoney(statement)), tables: [...tables].sort() };
}

describe('J-score.offices and J-score.issues', () => {
  it("reads the feature only through J-score.offices' benchmark read", async () => {
    const offices = await runCaptured(scoreOffices, { scope: 'all', reason: 'nightly' });
    const issues = await runCaptured(scoreIssues, { scope: 'all' });
    expect(offices.length).toBeGreaterThan(0);
    expect(statementsNamingFeatureTables(issues)).toEqual([]);
    const { others, tables } = splitScoreMoney(offices);
    expect(others).toEqual([]);
    // One read per batch, of the benchmarks and the scopes only: no person's receipts.
    expect(
      offices.filter((statement) => statement.trimStart().startsWith(SCORE_MONEY_MARKER)),
    ).toHaveLength(1);
    expect(tables).toEqual(['money_scopes', 'money_win_benchmarks']);
  });

  it("the same output with the feature's tables emptied", async () => {
    await runCaptured(scoreOffices, { scope: 'all', reason: 'nightly' });
    await runCaptured(scoreIssues, { scope: 'all' });
    const filled = { scores: await officeScores(), issues: await officeIssues() };
    expect(JSON.stringify(filled.scores)).toContain(fixture.officeId);
    await emptyFeature();
    await getTestDb().execute(sql`delete from office_issues`);
    await runCaptured(scoreOffices, { scope: 'all', reason: 'nightly' });
    await runCaptured(scoreIssues, { scope: 'all' });
    expect({ scores: await officeScores(), issues: await officeIssues() }).toEqual(filled);
  });
});

describe('J-tiles.prewarm', () => {
  it(
    'reads no table of the feature, and writes the same tiles with them emptied',
    { timeout: RUN_TIMEOUT_MS },
    async () => {
      await insertTileWorld(getTestDb());
      const statements = await runCaptured(tilesPrewarmJob, { reason: 'score' });
      expect(statements.length).toBeGreaterThan(0);
      expect(statementsNamingFeatureTables(statements)).toEqual([]);
      const filled = await tileObjects();
      expect(filled.size).toBeGreaterThan(0);
      await emptyFeature();
      await getTestDb().execute(sql`delete from tile_versions`);
      await runCaptured(tilesPrewarmJob, { reason: 'score' });
      expect(await tileObjects()).toEqual(filled);
    },
  );
});

describe('J-notify.event', () => {
  // A public declaration on the fixture office, followed by a user, and a deadline change of it.
  async function scene(): Promise<{ declarationId: string }> {
    const db = getTestDb();
    const declarer = await insertUser(db);
    const follower = await insertUser(db);
    await insertFollow(db, {
      followerId: follower.id,
      targetType: 'office',
      targetId: fixture.officeId,
    });
    const declaration = await insertDeclaration(db, {
      userId: declarer.id,
      officeId: fixture.officeId,
      public: true,
      announcedAt: null,
    });
    return { declarationId: declaration.id };
  }

  it('reads no table of the feature', async () => {
    const { declarationId } = await scene();
    const statements = await runCaptured(notifyEvent, {
      event: 'public_declaration',
      declarationId,
    });
    expect(statements.length).toBeGreaterThan(0);
    expect(statementsNamingFeatureTables(statements)).toEqual([]);
  });

  it("the same output with the feature's tables emptied", async () => {
    const { declarationId } = await scene();
    await runCaptured(notifyEvent, { event: 'public_declaration', declarationId });
    const filled = await notificationRows();
    expect(filled.length).toBeGreaterThan(0);
    await getTestDb().execute(sql`delete from notifications`);
    await getTestDb().execute(
      sql`update declarations set announced_at = null where id = ${declarationId}::uuid`,
    );
    await emptyFeature();
    await runCaptured(notifyEvent, { event: 'public_declaration', declarationId });
    expect(await notificationRows()).toEqual(filled);
  });
});

// TEST-records-no-ranking, the worker half: the same jobs on the record fixture, which turns
// `records_on` and `topic_lines_on` on with a House body at `listed`.

describe('the worker paths read no record', () => {
  let record: RecordSurfaceFixture;

  beforeEach(async () => {
    record = await insertRecordSurfaceFixture(getTestDb());
  });

  /** Empties the record tables, the switches back off, and the stored objects. */
  async function emptyRecords(): Promise<void> {
    await clearRecordTables(getTestDb());
    await resetStorage();
  }

  it('J-score.offices and J-score.issues read no record table and write the same with them emptied', async () => {
    const statements = [
      ...(await runCaptured(scoreOffices, { scope: 'all', reason: 'nightly' })),
      ...(await runCaptured(scoreIssues, { scope: 'all' })),
    ];
    expect(statements.length).toBeGreaterThan(0);
    // The one admitted money read names the benchmarks and the scopes, never a record table.
    const { others, tables } = splitScoreMoney(statements);
    expect(others).toEqual([]);
    expect(tables).toEqual(['money_scopes', 'money_win_benchmarks']);
    const filled = { scores: await officeScores(), issues: await officeIssues() };
    expect(JSON.stringify(filled.scores)).toContain(record.officeId);
    await emptyRecords();
    await getTestDb().execute(sql`delete from office_issues`);
    await runCaptured(scoreOffices, { scope: 'all', reason: 'nightly' });
    await runCaptured(scoreIssues, { scope: 'all' });
    expect({ scores: await officeScores(), issues: await officeIssues() }).toEqual(filled);
  });

  it(
    'J-tiles.prewarm reads no record table and writes the same tiles with them emptied',
    { timeout: RUN_TIMEOUT_MS },
    async () => {
      await insertTileWorld(getTestDb());
      const statements = await runCaptured(tilesPrewarmJob, { reason: 'score' });
      expect(statements.length).toBeGreaterThan(0);
      expect(statementsNamingFeatureTables(statements)).toEqual([]);
      const filled = await tileObjects();
      expect(filled.size).toBeGreaterThan(0);
      await emptyRecords();
      await getTestDb().execute(sql`delete from tile_versions`);
      await runCaptured(tilesPrewarmJob, { reason: 'score' });
      expect(await tileObjects()).toEqual(filled);
    },
  );

  describe('J-notify.event', () => {
    async function declarationScene(): Promise<{ declarationId: string }> {
      const db = getTestDb();
      const declarer = await insertUser(db);
      const follower = await insertUser(db);
      await insertFollow(db, {
        followerId: follower.id,
        targetType: 'office',
        targetId: record.officeId,
      });
      const declaration = await insertDeclaration(db, {
        userId: declarer.id,
        officeId: record.officeId,
        public: true,
        announcedAt: null,
      });
      return { declarationId: declaration.id };
    }

    async function followPayload(): Promise<JobPayload<'notify.event'>> {
      const follower = await insertUser(getTestDb());
      return {
        event: 'follow',
        followerId: follower.id,
        targetType: 'person',
        targetId: record.holderId,
      };
    }

    it('a public declaration on the record office reads no record table and writes the same with them emptied', async () => {
      const { declarationId } = await declarationScene();
      const statements = await runCaptured(notifyEvent, {
        event: 'public_declaration',
        declarationId,
      });
      expect(statements.length).toBeGreaterThan(0);
      expect(statementsNamingFeatureTables(statements)).toEqual([]);
      const filled = await notificationRows();
      expect(filled.length).toBeGreaterThan(0);
      await getTestDb().execute(sql`delete from notifications`);
      await getTestDb().execute(
        sql`update declarations set announced_at = null where id = ${declarationId}::uuid`,
      );
      await emptyRecords();
      await runCaptured(notifyEvent, { event: 'public_declaration', declarationId });
      expect(await notificationRows()).toEqual(filled);
    });

    it('a follow of the record holder reads no record table and writes the same with them emptied', async () => {
      const payload = await followPayload();
      const statements = await runCaptured(notifyEvent, payload);
      expect(statementsNamingFeatureTables(statements)).toEqual([]);
      const filled = await notificationRows();
      await emptyRecords();
      await runCaptured(notifyEvent, payload);
      expect(await notificationRows()).toEqual(filled);
    });
  });
});

// The alert branches of J-notify.event (INV-85 as D-948 reads it): `new_votes` reads the
// record tables only through the vote alert's marked statements and no money table; `new_money`
// reads the money tables only through the money alert's marked statements and no record table.
// Their rows are the one difference D-948 allows: with the feature's tables emptied, none is written.

const VOTE_MARKER = '/* alert-new-vote */';
const MONEY_MARKER = '/* alert-new-money */';
// The tables each branch may read: the vote, its measure and label, the body's stage and its
// scope's lists (the Record section's visibility), and the holds; the cycle totals, the scope's
// loaded cycles, the holds, and the withdrawn campaign links.
const VOTE_TABLES = [
  'roll_calls',
  'member_votes',
  'measures',
  'measure_labels',
  'record_bodies',
  'record_scope_rules',
  'record_holds',
  'record_overrides',
];
const MONEY_TABLES = [
  'money_person_cycles',
  'money_scopes',
  'record_holds',
  'finance_filer_links',
  'record_overrides',
];

/** The feature tables a statement names, as the capture matches them. */
function featureTablesOf(statement: string): string[] {
  return FEATURE_TABLES.filter((table) =>
    new RegExp(`(?<![A-Za-z0-9_])${table}(?![A-Za-z0-9_])`, 'i').test(statement),
  );
}

/** Every statement naming a feature table opens with the marker and names only `allowed`. */
function expectOnlyMarkedReads(
  statements: readonly string[],
  marker: string,
  allowed: readonly string[],
): void {
  const reads = statementsNamingFeatureTables(statements);
  expect(reads.length).toBeGreaterThan(0);
  for (const statement of reads) {
    expect(statement.trimStart().startsWith(marker), statement).toBe(true);
    expect(
      featureTablesOf(statement).filter((table) => !allowed.includes(table)),
      statement,
    ).toEqual([]);
  }
}

describe('J-notify.event alert branches', () => {
  it('new_votes reads the record tables only through its marked reader, and no money table', async () => {
    const db = getTestDb();
    const record = await insertRecordSurfaceFixture(db);
    const [rollCall] = await db.execute<{ id: string }>(sql`select id from roll_calls`, 'objects');
    const follower = await insertUser(db);
    await insertFollow(db, {
      followerId: follower.id,
      targetType: 'office',
      targetId: record.officeId,
    });
    const bundle = await insertDataBundle(db, {
      kind: 'records',
      stats: { new_roll_calls: { 'us-house': [rollCall?.id] } },
    });
    const payload = { event: 'new_votes', bundleId: bundle.id, bodyKey: 'us-house' } as const;
    expectOnlyMarkedReads(await runCaptured(notifyEvent, payload), VOTE_MARKER, VOTE_TABLES);
    const filled = await notificationRows();
    expect(filled).toHaveLength(1);
    expect(filled[0]).toContain('"new_vote"');
    // Emptied, with the switch back off: the alert is the only difference, and it is gone.
    await db.execute(sql`delete from notifications`);
    await clearRecordTables(db);
    await runCaptured(notifyEvent, payload);
    expect(await notificationRows()).toEqual([]);
  });

  it('new_money reads the money tables only through its marked reader, and no record table', async () => {
    const db = getTestDb();
    const [holder] = fixture.personIds;
    const follower = await insertUser(db);
    await insertFollow(db, {
      followerId: follower.id,
      targetType: 'office',
      targetId: fixture.officeId,
    });
    const bundle = await insertDataBundle(db, {
      kind: 'money',
      stats: { new_money_people: { federal: [holder] } },
    });
    const payload = { event: 'new_money', bundleId: bundle.id, scope: 'federal' } as const;
    expectOnlyMarkedReads(await runCaptured(notifyEvent, payload), MONEY_MARKER, MONEY_TABLES);
    const filled = await notificationRows();
    expect(filled).toHaveLength(1);
    expect(filled[0]).toContain('"new_money"');
    await db.execute(sql`delete from notifications`);
    await emptyFeature();
    await runCaptured(notifyEvent, payload);
    expect(await notificationRows()).toEqual([]);
  });
});
