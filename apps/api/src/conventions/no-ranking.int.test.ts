import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  captureStatements,
  clearMoneyTables,
  clearRecordTables,
  insertConsents,
  insertM16World,
  insertMoneySurfaceFixture,
  insertRecordHold,
  insertRecordSurfaceFixture,
  insertSuggestion,
  insertUser,
  isRecordsLiveStatement,
  itWithFeedOpen,
  loadM16Bundles,
  M16_LOAD_NOW,
  M16_MARKER,
  RECORD_MARKER,
  resetDb,
  setOfficeIssues,
  setRecordScopeRule,
  setUserDistricts,
  setUserIssues,
  statementsNamingFeatureTables,
} from '@citizenrun/db/testing';
import type {
  InsertedM16World,
  MoneySurfaceFixture,
  RecordSurfaceFixture,
} from '@citizenrun/db/testing';
import { CONFIDENCE_FACTOR, RECORD_ACTIVITY_MIN, SearchResultSchema } from '@citizenrun/shared';
import type { OfficeWinLine } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as WinPathMoney from '../services/offices/win-path-money.ts';
import type * as WinPathRecord from '../services/offices/win-path-record.ts';
import { resetRecordContextCache } from '../services/records/context.ts';
import { turnRecordSwitches } from '../services/records/testing/record-fixture.ts';
import {
  RECORD_KEYS,
  SHARED_THING_SCHEMA,
  WIN_LINE_SCHEMA,
  bodyKeys,
  diffPaths,
  districtOf,
  documentSchemas,
  isFeaturedPath,
  isWinLineItemPath,
  maskFeatured,
  runAgainstPersonsOf,
  propertyNames,
  referencedSchemas,
  winLinesOf,
  withoutWinLineItems,
} from './record-boundary.fixtures.ts';
import type { WinLineBody } from './record-boundary.fixtures.ts';
import { signIn } from '../testing/auth.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import type { TestAuth } from '../testing/request.ts';

// TEST-money-no-ranking and TEST-records-no-ranking, the API paths (CTL-109, INV-73, INV-85, as
// D-948 reads them). The ranking and listing paths read the feature's tables only through the card
// path's one statement (`recordsLiveOfficeIds`) and the win line's two readers, which 12c 13.2 rule
// (c) admits (`buildWinLineMoney`, `buildWinLineRecord`). The readers are found by taking them out:
// each path is read once with both stubbed through the module seam, and then reads no table of the
// feature but the card path's statement. With them, a path answers as with the tables emptied, the
// featured officeholder (12c 13.1) and the win line's money and record items aside (13.2 item 3),
// and each reader's cases prove it applies the switch, the scope rules, the holds and the race rule.
// The feed and the suggestions carry no win line item. The og input is built later; its case joins
// this file with it.

const IOS = 'ios/1.4.0';
const FLAG_CACHE_MS = 30_000;

/** The marker comments of the win line's two readers' statements (12c 13.2 item 2). */
const MONEY_READER_MARKER = '/* win-path-money */';
const RECORD_READER_MARKER = '/* win-path-record */';

// The win line's two readers through the module seam: the real ones, or stubbed out (no item, no
// read) for the read that shows what a path reads without them.
const seam = vi.hoisted(() => ({ withoutReaders: false }));

vi.mock('../services/offices/win-path-money.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof WinPathMoney>();
  return {
    ...actual,
    buildWinLineMoney: (...args: Parameters<typeof actual.buildWinLineMoney>) =>
      seam.withoutReaders
        ? Promise.resolve(new Map<string, OfficeWinLine['money']>())
        : actual.buildWinLineMoney(...args),
  };
});

vi.mock('../services/offices/win-path-record.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof WinPathRecord>();
  return {
    ...actual,
    buildWinLineRecord: (...args: Parameters<typeof actual.buildWinLineRecord>) =>
      seam.withoutReaders
        ? Promise.resolve(new Map<string, OfficeWinLine['record']>())
        : actual.buildWinLineRecord(...args),
  };
});

type Path = { name: string; path: string; query: Record<string, string> };

/** The ranking and listing reads of the API, each as a signed-in user with issues reaches it. */
const PATHS: readonly Path[] = [
  { name: 'explore', path: '/v1/explore', query: {} },
  { name: 'offices by opportunity', path: '/v1/offices', query: { sort: 'opportunity' } },
  {
    name: 'the nation by opportunity',
    path: '/v1/offices',
    query: { sort: 'opportunity', scope: 'nation' },
  },
  { name: 'search for the marker', path: '/v1/search', query: { q: 'Zqxmoney' } },
  { name: 'search for the holder', path: '/v1/search', query: { q: 'Fixture Moneyholder' } },
];

const NATION = 'the nation by opportunity';

// Values a response may carry that change on each request whatever the tables hold.
const VOLATILE_KEYS: ReadonlySet<string> = new Set(['searchId']);

let app: TestApp;
let fixture: MoneySurfaceFixture;
let auth: TestAuth;
let userId: string;

beforeEach(async () => {
  app = await createTestApp();
  fixture = await insertMoneySurfaceFixture(app.deps.db);
  resetRecordContextCache();
  app.deps.clock.advance(FLAG_CACHE_MS);
  // A user whose districts hold the fixture office, with issues.
  const [office] = await app.deps.db.execute<{ district_id: string }>(
    sql`select district_id from offices where id = ${fixture.officeId}::uuid`,
    'objects',
  );
  const user = await insertUser(app.deps.db);
  userId = user.id;
  await insertConsents(app.deps.db, user.id);
  await setUserIssues(app.deps.db, user.id);
  await setUserDistricts(app.deps.db, user.id, [office?.district_id ?? '']);
  auth = await signIn(app.deps.db, user, 'bearer');
});

function withoutVolatile(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutVolatile);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !VOLATILE_KEYS.has(key))
        .map(([key, child]) => [key, withoutVolatile(child)]),
    );
  }
  return value;
}

type Read = { body: unknown; statements: string[]; cacheControl: string | null };

/**
 * Each path read once, with the statements its request sent and its Cache-Control; with
 * `withoutReaders`, the win line's two readers stubbed out. The clock does not move.
 */
async function readEach(
  paths: readonly Path[],
  opts: { withoutReaders?: boolean } = {},
): Promise<Map<string, Read>> {
  const reads = new Map<string, Read>();
  seam.withoutReaders = opts.withoutReaders === true;
  try {
    for (const { name, path, query } of paths) {
      const { result, statements } = await captureStatements(async () => {
        const response = await app.request.get(path, { auth, client: IOS, query });
        const text = await response.text();
        expect(response.status, `${name}: ${text.slice(0, 200)}`).toBe(200);
        return {
          body: withoutVolatile(JSON.parse(text)),
          cacheControl: response.headers.get('cache-control'),
        };
      });
      reads.set(name, { ...result, statements });
    }
  } finally {
    seam.withoutReaders = false;
  }
  return reads;
}

/** After a change of a switch, a scope rule or a table: the next request reads it afresh. */
function settle(): void {
  resetRecordContextCache();
  app.deps.clock.advance(FLAG_CACHE_MS);
}

async function setFlag(key: 'funding_on' | 'records_on', enabled: boolean): Promise<void> {
  await app.deps.db.execute(sql`update app_flags set enabled = ${enabled} where key = ${key}`);
}

/** The statements that open with the marker. */
function marked(statements: readonly string[], marker: string): string[] {
  return statements.filter((statement) => statement.trimStart().startsWith(marker));
}

/**
 * The statements naming a table of the feature that open with a marker comment other than the win
 * line readers' and the card path's: a reader 13.2 does not admit on these paths.
 */
function foreignMarked(statements: readonly string[]): string[] {
  return statementsNamingFeatureTables(statements).filter((statement) => {
    const text = statement.trimStart();
    return (
      text.startsWith('/*') &&
      !text.startsWith(MONEY_READER_MARKER) &&
      !text.startsWith(RECORD_READER_MARKER) &&
      !isRecordsLiveStatement(statement)
    );
  });
}

/** The money fixture's officeholder and its filed candidate, of one race. */
function moneyPeople(): { holder: string; candidate: string } {
  const [holder, candidate] = fixture.personIds;
  if (holder === undefined || candidate === undefined) {
    throw new Error('The money fixture names an officeholder and a candidate.');
  }
  return { holder, candidate };
}

/** The win line of an office in a body; undefined when the body does not list it. */
function winLineOf(body: unknown, officeId: string): WinLineBody | undefined {
  return winLinesOf(body).find((found) => found.officeId === officeId)?.winLine;
}

/** Whether a body carries a money or record item. */
function carriesItem(body: unknown): boolean {
  return winLinesOf(body).some(
    ({ winLine }) =>
      (winLine.money !== null && winLine.money !== undefined) ||
      (winLine.record !== null && winLine.record !== undefined),
  );
}

describe('the API ranking paths read money only through the win line', () => {
  beforeEach(async () => {
    await setFlag('records_on', false);
    settle();
  });

  it('with funding_on off, no path reads a table of the feature or carries a money item', async () => {
    await setFlag('funding_on', false);
    settle();
    const reads = await readEach(PATHS);
    for (const [name, { body, statements }] of reads) {
      expect(statements.length, name).toBeGreaterThan(0);
      expect(statementsNamingFeatureTables(statements), name).toEqual([]);
      for (const { winLine } of winLinesOf(body)) {
        expect(winLine.money, name).toBeNull();
        // Switched off is never "not known" (A1 notKnown).
        expect(winLine.notKnown, name).not.toContain('money');
      }
    }
    // The nation's list reaches the fixture office: the switch was read on a path that lists it.
    expect(winLineOf(reads.get(NATION)?.body, fixture.officeId)).toBeDefined();
  });

  it("the feature's tables are read only by the win line's money reader", async () => {
    const without = await readEach(PATHS, { withoutReaders: true });
    for (const [name, { statements }] of without) {
      expect(statements.length, name).toBeGreaterThan(0);
      expect(statementsNamingFeatureTables(statements), name).toEqual([]);
    }
    settle();
    const reads = await readEach(PATHS);
    const all = [...reads.values()].flatMap((read) => read.statements);
    // The reader ran, and every marked read of the feature on these paths is its own.
    expect(marked(all, MONEY_READER_MARKER).length).toBeGreaterThan(0);
    expect(foreignMarked(all)).toEqual([]);
    // The fixture office's line carries its holder's money with the proof's as-of.
    const money = winLineOf(reads.get(NATION)?.body, fixture.officeId)?.money;
    expect(money).toMatchObject({
      personId: moneyPeople().holder,
      totalReceiptsCents: 400_000_000,
    });
    expect(money?.proof?.checkedAt).toEqual(expect.any(String));
    // A list holding a money item is never kept by a shared cache (12c 1.4).
    for (const [name, { body, cacheControl }] of reads) {
      if (carriesItem(body)) {
        expect(cacheControl, name).toBe('no-store');
      }
    }
    expect(carriesItem(reads.get(NATION)?.body)).toBe(true);
  });

  it("the same output with the feature's tables emptied, the win line's money item aside", async () => {
    const filled = await readEach(PATHS);
    await clearMoneyTables(app.deps.db);
    settle();
    const emptied = await readEach(PATHS);
    for (const { name } of PATHS) {
      expect(withoutWinLineItems(emptied.get(name)?.body), name).toEqual(
        withoutWinLineItems(filled.get(name)?.body),
      );
    }
  });

  it('before masking the money item is the only difference, and a scope with no loaded period removes it', async () => {
    const filled = await readEach(PATHS);
    // The scope rule (fundingShown): the federal scope with no loaded period.
    await app.deps.db.execute(sql`delete from money_scopes where scope = 'federal'`);
    settle();
    const unloaded = await readEach(PATHS);
    await clearMoneyTables(app.deps.db);
    settle();
    const emptied = await readEach(PATHS);
    const differing: string[] = [];
    for (const { name } of PATHS) {
      differing.push(
        ...diffPaths(filled.get(name)?.body, emptied.get(name)?.body).map(
          (path) => `${name}${path}`,
        ),
      );
    }
    expect(differing.some((path) => path.endsWith('.winLine.money'))).toBe(true);
    expect(differing.filter((path) => !isWinLineItemPath(path))).toEqual([]);
    // With the scope unloaded the reader reads no money row and every path answers as emptied.
    for (const { name } of PATHS) {
      expect(marked(unloaded.get(name)?.statements ?? [], MONEY_READER_MARKER), name).toEqual([]);
      expect(unloaded.get(name)?.body, name).toEqual(emptied.get(name)?.body);
    }
  });

  it('the money item rests on no row: holding every money row of the fixture changes no path', async () => {
    // The item is the holder's period summary, which no hold target names (12c 3.1
    // RecordTargetType); the Funding section's total stands under the same holds. A held or
    // withdrawn row reaches no path.
    const db = app.deps.db;
    const before = await readEach(PATHS);
    const rows = await db.execute<{ id: string; source_key: string }>(
      sql`select r.id, r.source_key from money_receipts r
          where not exists (
            select 1 from record_holds h
            where h.status = 'active' and h.target_type = 'money_row'
              and h.target_key = r.source_key)`,
      'objects',
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      await insertRecordHold(db, {
        targetType: 'money_row',
        targetKey: row.source_key,
        targetId: row.id,
        personId: moneyPeople().holder,
      });
    }
    settle();
    const held = await readEach(PATHS);
    for (const { name } of PATHS) {
      expect(held.get(name)?.body, name).toEqual(before.get(name)?.body);
      const text = JSON.stringify(held.get(name)?.body);
      for (const cents of [fixture.heldRowCents, fixture.overriddenRowCents, 987_654_321]) {
        expect(text, name).not.toContain(String(cents));
      }
    }
    expect(winLineOf(held.get(NATION)?.body, fixture.officeId)?.money).toMatchObject({
      personId: moneyPeople().holder,
    });
  });

  it("the race rule: a race pending for one candidate holds back the holder's money item", async () => {
    const db = app.deps.db;
    const [election] = await db.execute<{ id: string }>(
      sql`select id from elections where office_id = ${fixture.officeId}::uuid`,
      'objects',
    );
    expect(election).toBeDefined();
    // The holder's and the filed candidate's periods are of the office's race.
    for (const personId of [moneyPeople().holder, moneyPeople().candidate]) {
      await db.execute(
        sql`update money_person_cycles set election_id = ${election?.id ?? null}::uuid
            where person_id = ${personId}::uuid`,
      );
    }
    settle();
    const open = await readEach(PATHS);
    expect(winLineOf(open.get(NATION)?.body, fixture.officeId)?.money).toMatchObject({
      personId: moneyPeople().holder,
    });
    // The candidate's period is pending: the whole race is (CTL-112, L-46).
    await db.execute(
      sql`update money_person_cycles set coverage = 'race_pending'
          where person_id = ${moneyPeople().candidate}::uuid`,
    );
    settle();
    const pending = await readEach(PATHS);
    expect(winLineOf(pending.get(NATION)?.body, fixture.officeId)?.money).toBeNull();
    await clearMoneyTables(db);
    settle();
    const emptied = await readEach(PATHS);
    for (const { name } of PATHS) {
      expect(pending.get(name)?.body, name).toEqual(emptied.get(name)?.body);
    }
  });

  it('no person is ranked by money on these paths', async () => {
    const reads = await readEach(PATHS);
    for (const [name, { body }] of reads) {
      const text = JSON.stringify(body);
      expect(text, name).not.toContain('Zqxmoney');
      expect(text, name).not.toContain('987654321');
      // A money item names its own office's holder up next, and no one else.
      for (const { officeId, winLine } of winLinesOf(body)) {
        if (winLine.money !== null && winLine.money !== undefined) {
          expect([officeId, winLine.money.personId], name).toEqual([
            fixture.officeId,
            moneyPeople().holder,
          ]);
        }
      }
    }
  });

  itWithFeedOpen(
    'the feed and the suggestions read no table of the feature and carry no money item',
    async () => {
      await insertSuggestion(app.deps.db, {
        userId,
        targetType: 'office',
        targetId: fixture.officeId,
        score: 1,
        reason: 'similar_office',
      });
      const reads = await readEach([
        { name: 'feed', path: '/v1/feed', query: {} },
        { name: 'suggestions', path: '/v1/suggestions', query: {} },
      ]);
      for (const [name, { body, statements }] of reads) {
        expect(statementsNamingFeatureTables(statements), name).toEqual([]);
        for (const { winLine } of winLinesOf(body)) {
          expect(winLine.money, name).toBeNull();
          expect(winLine.notKnown, name).not.toContain('money');
        }
      }
      // The suggestion is the fixture office: its summary was built on this path.
      expect(winLineOf(reads.get('suggestions')?.body, fixture.officeId)).toBeDefined();
    },
  );
});

// TEST-records-no-ranking (12c 13.2 items 1 to 4, CTL-109, INV-73, INV-85 as D-948 reads them).

/** The ranking and listing reads of the API on the record fixture. */
const RECORD_PATHS: readonly Path[] = [
  ...PATHS.filter((each) => each.path !== '/v1/search'),
  { name: 'search for the record marker', path: '/v1/search', query: { q: RECORD_MARKER } },
  {
    name: 'search for the record holder',
    path: '/v1/search',
    query: { q: 'Fixture Recordholder' },
  },
];

/**
 * The office values the body-level record count moves (D-948): `offices.record_activity`,
 * the relevance basis and confidence factor J-score.offices derives from it, and the combined rank
 * they weight (`overall`, and the stored `overall_base` its sort reads).
 */
const RECORD_ACTIVITY_KEYS: readonly string[] = [
  'recordActivity',
  'relevanceBasis',
  'confidenceFactor',
  'overallBase',
  'overall',
];

/** Whether a dotted path ends at a value the body-level record count moves. */
function isRecordActivityPath(path: string): boolean {
  return RECORD_ACTIVITY_KEYS.includes(path.split('.').at(-1) ?? '');
}

/** The value with every value the body-level record count moves set to null. */
function maskRecordActivity(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(maskRecordActivity);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      RECORD_ACTIVITY_KEYS.includes(key) ? null : maskRecordActivity(child),
    ]),
  );
}

/** Every office score a body carries, in the order the body lists the offices. */
function scoresOf(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value.flatMap(scoresOf);
  }
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  const row = value as Record<string, unknown>;
  const own =
    'opportunity' in row
      ? [
          [
            row['id'] ?? row['officeId'],
            row['ease'],
            row['easeConfidence'],
            row['impact'],
            row['opportunity'],
            row['overall'],
            row['votesToWin'],
          ],
        ]
      : [];
  return [...own, ...Object.values(row).flatMap(scoresOf)];
}

/**
 * The surface shapes of the document that carry no record key outside the win line (12c 13.2 item 4)
 * and what a person's own post shares (D-1160).
 */
const RECORD_SURFACE_SCHEMAS = [
  'OfficeSummary',
  'OfficeExploreItem',
  'ExploreItem',
  'OfficeSearchItem',
  'SearchItem',
  'SearchResult',
  'NotificationView',
];

describe('the API ranking paths read records only through the card path and the win line', () => {
  let record: RecordSurfaceFixture;

  beforeEach(async () => {
    record = await insertRecordSurfaceFixture(app.deps.db);
    resetRecordContextCache();
    app.deps.clock.advance(FLAG_CACHE_MS);
    // The user's districts hold both fixture offices.
    await setUserDistricts(app.deps.db, userId, [
      await districtOf(app.deps.db, fixture.officeId),
      await districtOf(app.deps.db, record.officeId),
    ]);
  });

  /**
   * The record office scored as J-score.offices would score it with `activity` as its body-level
   * count (null: the bundle carries none), on one of the viewer's issues, so its combined rank is
   * known and moves with the count.
   */
  async function scoreRecordOffice(activity: number | null): Promise<void> {
    const db = app.deps.db;
    const [issue] = await db.execute<{ issue_id: string }>(
      sql`select issue_id from user_issues where user_id = ${userId}::uuid order by issue_id limit 1`,
      'objects',
    );
    expect(issue).toBeDefined();
    await setOfficeIssues(db, record.officeId, [{ issueId: issue?.issue_id ?? '', relevance: 3 }]);
    const basis =
      activity !== null && activity >= RECORD_ACTIVITY_MIN ? 'record_activity' : 'default';
    const factor = CONFIDENCE_FACTOR[basis];
    await db.execute(
      sql`update offices set scale = 1, pivot = 1, term_factor = 1, ease = 50, rank_base = 0.5,
            pay_factor = 0.8, record_activity = ${activity}, relevance_basis = ${basis},
            confidence_factor = ${factor}, overall_base = ${0.5 * 0.8 * factor}
          where id = ${record.officeId}::uuid`,
    );
  }

  /** The holder up next of each fixture office. */
  function holderOf(officeId: unknown): string | undefined {
    if (officeId === record.officeId) {
      return record.holderId;
    }
    return officeId === fixture.officeId ? moneyPeople().holder : undefined;
  }

  /** Every path lists the record office with no record item, and nothing of the record. */
  function expectNoRecordItem(reads: Map<string, Read>): void {
    for (const [name, { body }] of reads) {
      expect(JSON.stringify(body).toLowerCase(), name).not.toContain(RECORD_MARKER.toLowerCase());
      for (const { winLine } of winLinesOf(body)) {
        expect(winLine.record, name).toBeNull();
      }
    }
    const line = winLineOf(reads.get(NATION)?.body, record.officeId);
    expect(line).toBeDefined();
    // Held or switched off is never "not known" (A1 notKnown).
    expect(line?.notKnown).not.toContain('record');
  }

  it('with records_on off the record reader reads nothing; with funding_on off too, no path reads the feature', async () => {
    await setFlag('records_on', false);
    settle();
    const recordsOff = await readEach(RECORD_PATHS);
    for (const [name, { statements }] of recordsOff) {
      expect(marked(statements, RECORD_READER_MARKER), name).toEqual([]);
      expect(statements.filter(isRecordsLiveStatement), name).toEqual([]);
    }
    expectNoRecordItem(recordsOff);
    // The money item has its own switch.
    expect(winLineOf(recordsOff.get(NATION)?.body, fixture.officeId)?.money).toMatchObject({
      personId: moneyPeople().holder,
    });
    await setFlag('funding_on', false);
    settle();
    for (const [name, { body, statements }] of await readEach(RECORD_PATHS)) {
      expect(statements.length, name).toBeGreaterThan(0);
      expect(statementsNamingFeatureTables(statements), name).toEqual([]);
      for (const { winLine } of winLinesOf(body)) {
        expect([winLine.money, winLine.record], name).toEqual([null, null]);
        expect(winLine.notKnown, name).not.toContain('money');
        expect(winLine.notKnown, name).not.toContain('record');
      }
    }
  });

  it("the record tables are read only by the card path's one statement and the win line's readers", async () => {
    const without = await readEach(RECORD_PATHS, { withoutReaders: true });
    const live: string[] = [];
    for (const [name, { body, statements }] of without) {
      expect(statements.length, name).toBeGreaterThan(0);
      expect(
        statementsNamingFeatureTables(statements, { allowRecordsLiveOfficeIds: true }),
        name,
      ).toEqual([]);
      if (statements.some(isRecordsLiveStatement)) {
        live.push(name);
        // Only a path that builds an OfficeSummary sends it.
        expect(JSON.stringify(body), name).toContain('featuredOfficeholder');
      }
    }
    // The nation's list reaches the record office, whose body is live: the card read ran there.
    expect(JSON.stringify(without.get(NATION)?.body)).toContain(record.officeId);
    expect(live).toContain(NATION);
    settle();
    const reads = await readEach(RECORD_PATHS);
    const all = [...reads.values()].flatMap((read) => read.statements);
    expect(marked(all, RECORD_READER_MARKER).length).toBeGreaterThan(0);
    expect(marked(all, MONEY_READER_MARKER).length).toBeGreaterThan(0);
    expect(foreignMarked(all)).toEqual([]);
    // The card of a live body loses its portrait and keeps its holder's record item (12c 13.1).
    const line = winLineOf(reads.get(NATION)?.body, record.officeId);
    expect(line?.record).toMatchObject({
      personId: record.holderId,
      issueId: record.issueId,
      latest: { kind: 'vote', option: 'yes' },
    });
    for (const [name, { body, cacheControl }] of reads) {
      if (carriesItem(body)) {
        expect(cacheControl, name).toBe('no-store');
      }
    }
  });

  it("the same output with the record tables emptied, the featured officeholder, the win line's items and the record count's values aside", async () => {
    // Filled, the office's body has a count at the threshold; emptied, the next bundle carries
    // none and J-score.offices rescores it (D-948).
    await scoreRecordOffice(RECORD_ACTIVITY_MIN);
    settle();
    const filled = await readEach(RECORD_PATHS);
    await clearRecordTables(app.deps.db);
    await scoreRecordOffice(null);
    settle();
    const emptied = await readEach(RECORD_PATHS);
    const masked = (body: unknown) => withoutWinLineItems(maskFeatured(maskRecordActivity(body)));
    for (const { name } of RECORD_PATHS) {
      expect(masked(emptied.get(name)?.body), name).toEqual(masked(filled.get(name)?.body));
    }
  });

  it("before masking the only differences are the featured officeholder, the win line's items and the record count's values", async () => {
    await scoreRecordOffice(RECORD_ACTIVITY_MIN);
    settle();
    const filled = await readEach(RECORD_PATHS);
    await clearRecordTables(app.deps.db);
    await scoreRecordOffice(null);
    settle();
    const emptied = await readEach(RECORD_PATHS);
    const differing: string[] = [];
    for (const { name } of RECORD_PATHS) {
      differing.push(
        ...diffPaths(filled.get(name)?.body, emptied.get(name)?.body).map(
          (path) => `${name}${path}`,
        ),
      );
    }
    // With the body live the record office shows no featured officeholder and a record item;
    // emptied, it shows the holder and no item.
    expect(differing.some((path) => path.endsWith('.featuredOfficeholder'))).toBe(true);
    expect(differing.some((path) => path.endsWith('.winLine.record'))).toBe(true);
    // The combined rank moves with the count: the confidence factor of record_activity, then of default.
    expect(differing.some((path) => path.endsWith('.overall'))).toBe(true);
    expect(
      differing.filter(
        (path) => !isFeaturedPath(path) && !isWinLineItemPath(path) && !isRecordActivityPath(path),
      ),
    ).toEqual([]);
    const nation = filled.get(NATION)?.body;
    expect(JSON.stringify(nation)).toContain(record.officeId);
    // The live body's card names its holder only inside the win line.
    expect(JSON.stringify(withoutWinLineItems(nation))).not.toContain(record.holderId);
    expect(JSON.stringify(emptied.get(NATION)?.body)).toContain(record.holderId);
  });

  it("changing any member's vote, option or party leaves every score unchanged (D-948)", async () => {
    const db = app.deps.db;
    await scoreRecordOffice(RECORD_ACTIVITY_MIN);
    settle();
    const before = await readEach(RECORD_PATHS);
    const votes = await db.execute<{ person_id: string }>(
      sql`select person_id from member_votes`,
      'objects',
    );
    expect(votes.length).toBeGreaterThan(0);
    // Every option flipped, every member's party changed, every roll call's tallies changed.
    await db.execute(
      sql`update member_votes set option = case when option = 'yes' then 'no' else 'yes' end`,
    );
    await db.execute(
      sql`update people set party = case when party = 'zz_fixture_other' then 'zz_fixture_party'
                                         else 'zz_fixture_other' end
          where id in (select person_id from member_votes)`,
    );
    await db.execute(
      sql`update roll_calls set party_tallies = ${JSON.stringify([
        { party: 'zz_fixture_other', yes: 0, no: 1 },
      ])}::jsonb`,
    );
    settle();
    const changed = await readEach(RECORD_PATHS);
    // A member's vote removed.
    await db.execute(sql`delete from member_votes`);
    settle();
    const removed = await readEach(RECORD_PATHS);
    const scores = scoresOf(before.get(NATION)?.body);
    expect(JSON.stringify(scores)).toContain(record.officeId);
    expect(scores.some((row) => Array.isArray(row) && row[5] !== null)).toBe(true);
    for (const { name } of RECORD_PATHS) {
      expect(scoresOf(changed.get(name)?.body), name).toEqual(scoresOf(before.get(name)?.body));
      expect(scoresOf(removed.get(name)?.body), name).toEqual(scoresOf(before.get(name)?.body));
    }
  });

  it("a hold on the holder's vote takes the record item off every path (INV-82)", async () => {
    const db = app.deps.db;
    const [vote] = await db.execute<{ key: string; measure_id: string }>(
      sql`select rc.source_key || '|' || p.source_key as key, rc.measure_id
          from member_votes mv
          join roll_calls rc on rc.id = mv.roll_call_id
          join people p on p.id = mv.person_id
          where mv.person_id = ${record.holderId}::uuid`,
      'objects',
    );
    expect(vote).toBeDefined();
    const before = await readEach(RECORD_PATHS);
    expect(winLineOf(before.get(NATION)?.body, record.officeId)?.record).toMatchObject({
      personId: record.holderId,
    });
    await insertRecordHold(db, {
      targetType: 'member_vote',
      targetKey: vote?.key ?? '',
      personId: record.holderId,
      measureId: vote?.measure_id ?? null,
    });
    settle();
    expectNoRecordItem(await readEach(RECORD_PATHS));
  });

  it("a hold on the measure's label takes the record item off every path (INV-82)", async () => {
    const db = app.deps.db;
    const [measure] = await db.execute<{ id: string; source_key: string }>(
      sql`select id, source_key from measures where slug = ${record.measureSlug}`,
      'objects',
    );
    expect(measure).toBeDefined();
    await insertRecordHold(db, {
      targetType: 'measure_label',
      targetKey: measure?.source_key ?? '',
      measureId: measure?.id ?? null,
    });
    settle();
    expectNoRecordItem(await readEach(RECORD_PATHS));
  });

  it("the scope rule: with the scope's lists rule off no record is read, and every path answers as emptied", async () => {
    const db = app.deps.db;
    await setRecordScopeRule(db, 'US', { lists: 'off' });
    settle();
    const off = await readEach(RECORD_PATHS);
    for (const [name, { statements }] of off) {
      expect(marked(statements, RECORD_READER_MARKER), name).toEqual([]);
    }
    expectNoRecordItem(off);
    await clearRecordTables(db);
    settle();
    const emptied = await readEach(RECORD_PATHS);
    for (const { name } of RECORD_PATHS) {
      expect(off.get(name)?.body, name).toEqual(emptied.get(name)?.body);
    }
  });

  // The race rule proper, a race pending for one candidate pending for all, is the money item's
  // (CTL-112), proved in the money suite; the record item has no race state. INV-76 holds for it:
  // every person of the race alike, none named but the office's holder up next.
  it('every candidate of a race alike: a win line names only its holder up next, the same on every path', async () => {
    const reads = await readEach(RECORD_PATHS);
    const seen = new Map<string, string>();
    for (const [name, { body }] of reads) {
      for (const { officeId, winLine } of winLinesOf(body)) {
        const text = JSON.stringify(winLine);
        expect(text, name).not.toContain(record.candidateId);
        expect(text, name).not.toContain(moneyPeople().candidate);
        for (const item of [winLine.money, winLine.record]) {
          if (item !== null && item !== undefined) {
            expect(item.personId, name).toBe(holderOf(officeId));
          }
        }
        const key = String(officeId);
        const first = seen.get(key);
        if (first === undefined) {
          seen.set(key, text);
        } else {
          expect(text, `${name}: ${key}`).toBe(first);
        }
      }
    }
    expect(seen.has(record.officeId)).toBe(true);
    expect(winLineOf(reads.get(NATION)?.body, record.officeId)?.record).toMatchObject({
      personId: record.holderId,
    });
  });

  it('no surface schema or body carries a record key or value outside the win line, and each item has its receipt', async () => {
    const schemas = documentSchemas();
    const allowed = new Set([WIN_LINE_SCHEMA, SHARED_THING_SCHEMA]);
    for (const name of RECORD_SURFACE_SCHEMAS) {
      expect(schemas[name], name).toBeDefined();
      const names = propertyNames(schemas, schemas[name], allowed);
      expect(names.size, name).toBeGreaterThan(0);
      expect(
        RECORD_KEYS.filter((key) => names.has(key)),
        name,
      ).toEqual([]);
    }
    // The win line is the one place 12c 3.7 names, and its record item is its only record key.
    expect(referencedSchemas(schemas, schemas['OfficeSummary']).has(WIN_LINE_SCHEMA)).toBe(true);
    const lineNames = propertyNames(schemas, schemas[WIN_LINE_SCHEMA]);
    expect(RECORD_KEYS.filter((key) => lineNames.has(key))).toEqual(['record']);
    // What is shared comes inside a post alone: no office, search result or notification names it.
    for (const name of ['OfficeSummary', 'OfficeExploreItem', 'SearchResult', 'NotificationView']) {
      expect(referencedSchemas(schemas, schemas[name]).has(SHARED_THING_SCHEMA), name).toBe(false);
    }
    expect(referencedSchemas(schemas, schemas['PostView']).has(SHARED_THING_SCHEMA)).toBe(true);
    let items = 0;
    for (const [name, { body }] of await readEach(RECORD_PATHS)) {
      const rest = withoutWinLineItems(body);
      const keys = bodyKeys(rest);
      expect(
        RECORD_KEYS.filter((key) => keys.has(key)),
        name,
      ).toEqual([]);
      expect(JSON.stringify(rest).toLowerCase(), name).not.toContain(RECORD_MARKER.toLowerCase());
      // Each record item carries its row's official link, its as-of and its page (rule 1).
      for (const { winLine: line } of winLinesOf(body)) {
        if (line.record !== null && line.record !== undefined) {
          items += 1;
          expect(line.record.proof?.sourceUrl, name).toMatch(/^https:\/\//);
          expect(line.record.proof?.checkedAt, name).toEqual(expect.any(String));
          expect(line.record.latest?.itemUrl, name).toEqual(expect.any(String));
        }
      }
    }
    expect(items).toBeGreaterThan(0);
  });
});

// TEST-money-no-ranking and TEST-records-no-ranking for the state scopes, Form 3L rows, platform
// totals, registrants, earlier offices and local lists (CTL-109, INV-73, as
// D-948 reads them), loaded through the real loaders: the ranking paths read the feature's tables
// only through the card path's one statement and the win line's readers, and answer as with the
// tables emptied, the featured officeholder and the win line's items aside.

/** The ranking and listing reads on the world of these rows. */
const M16_PATHS: readonly Path[] = [
  { name: 'feed', path: '/v1/feed', query: {} },
  { name: 'explore', path: '/v1/explore', query: {} },
  { name: 'offices by opportunity', path: '/v1/offices', query: { sort: 'opportunity' } },
  {
    name: 'the nation by opportunity',
    path: '/v1/offices',
    query: { sort: 'opportunity', scope: 'nation' },
  },
  { name: 'search for the marker', path: '/v1/search', query: { q: M16_MARKER } },
  { name: 'search for the fixtures', path: '/v1/search', query: { q: 'Fixture' } },
  { name: 'suggestions', path: '/v1/suggestions', query: {} },
];

describe('the ranking paths with the state, Form 3L, earlier-office and local rows loaded', () => {
  let world: InsertedM16World;
  let dir: string;

  beforeEach(async () => {
    // A world of its own: the surface fixtures above are taken out first.
    await resetDb();
    dir = await mkdtemp(join(tmpdir(), 'm16-ranking-'));
    world = await insertM16World(app.deps.db);
    const loaded = await loadM16Bundles(app.deps.db, world, dir, M16_LOAD_NOW);
    expect([loaded.money.status, loaded.records.status]).toEqual(['loaded', 'loaded']);
    resetRecordContextCache();
    await turnRecordSwitches(app.deps.db, app.fakes.clock, {
      records: true,
      funding: true,
      directions: ['US', 'ZZ'],
    });
    const user = await insertUser(app.deps.db);
    userId = user.id;
    await insertConsents(app.deps.db, user.id);
    await setUserIssues(app.deps.db, user.id);
    const districts: string[] = [];
    for (const officeId of [
      world.officeId,
      world.waOfficeId,
      world.laOfficeId,
      world.councilOfficeId,
    ]) {
      districts.push(await districtOf(app.deps.db, officeId));
    }
    await setUserDistricts(app.deps.db, user.id, districts);
    for (const [index, officeId] of [world.councilOfficeId, world.waOfficeId].entries()) {
      await insertSuggestion(app.deps.db, {
        userId,
        targetType: 'office',
        targetId: officeId,
        score: 1 - index / 10,
        reason: 'similar_office',
      });
    }
    auth = await signIn(app.deps.db, user, 'bearer');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** Empties the feature's tables; the switch rows go back to the migration's values. */
  async function emptyFeature(): Promise<void> {
    await clearMoneyTables(app.deps.db);
    await clearRecordTables(app.deps.db);
    settle();
  }

  it("reads no feature table with these rows loaded, but the card path's one statement and the win line's readers", async () => {
    const without = await readEach(M16_PATHS, { withoutReaders: true });
    for (const [name, { statements }] of without) {
      expect(statements.length, name).toBeGreaterThan(0);
      expect(
        statementsNamingFeatureTables(statements, { allowRecordsLiveOfficeIds: true }),
        name,
      ).toEqual([]);
    }
    // The council office's local body is live: a path that lists it sent the card path's read.
    expect(JSON.stringify(without.get(NATION)?.body)).toContain(world.councilOfficeId);
    expect(without.get(NATION)?.statements.some(isRecordsLiveStatement)).toBe(true);
    settle();
    const reads = await readEach(M16_PATHS);
    const all = [...reads.values()].flatMap((read) => read.statements);
    expect(foreignMarked(all)).toEqual([]);
    // No path carries a name of the rows outside the win line.
    for (const [name, { body }] of reads) {
      expect(JSON.stringify(withoutWinLineItems(body)).toLowerCase(), name).not.toContain(
        M16_MARKER.toLowerCase(),
      );
    }
  });

  itWithFeedOpen(
    'the same output with these rows emptied, outside the win line and the featured officeholder',
    async () => {
      const filled = await readEach(M16_PATHS);
      await emptyFeature();
      const emptied = await readEach(M16_PATHS);
      for (const { name } of M16_PATHS) {
        expect(withoutWinLineItems(maskFeatured(emptied.get(name)?.body)), name).toEqual(
          withoutWinLineItems(maskFeatured(filled.get(name)?.body)),
        );
      }
      // A run-against card names nobody while the body is live, and the holder once it is not. That is
      // the only way the two reads of a card may differ.
      const live = runAgainstPersonsOf(filled.get('feed')?.body);
      const after = runAgainstPersonsOf(emptied.get('feed')?.body);
      const changed = [...after].filter(([officeId, person]) => live.get(officeId) !== person);
      expect(changed.length).toBeGreaterThan(0);
      for (const [officeId, person] of changed) {
        expect(live.get(officeId)).toBeNull();
        expect(person).not.toBeNull();
      }
      // Before masking, the council office's card showed no featured officeholder; emptied, it does.
      const differing: string[] = [];
      for (const { name } of M16_PATHS) {
        differing.push(
          ...diffPaths(filled.get(name)?.body, emptied.get(name)?.body).map(
            (path) => `${name}${path}`,
          ),
        );
      }
      expect(differing.some((path) => path.endsWith('.featuredOfficeholder'))).toBe(true);
      expect(differing.filter((path) => !isFeaturedPath(path) && !isWinLineItemPath(path))).toEqual(
        [],
      );
    },
  );

  it('search order ignores these rows', async () => {
    const ids = async (): Promise<string[]> => {
      const response = await app.request.get('/v1/search', {
        auth,
        client: IOS,
        query: { q: 'Fixture' },
      });
      expect(response.status).toBe(200);
      const result = SearchResultSchema.parse(await response.json());
      return result.items.map((item) =>
        item.kind === 'office'
          ? `office:${item.office.id}`
          : item.kind === 'person'
            ? `person:${item.person.id}`
            : `user:${item.user.id}`,
      );
    };
    const before = await ids();
    expect(before.length).toBeGreaterThan(1);
    await emptyFeature();
    expect(await ids()).toEqual(before);
  });
});
