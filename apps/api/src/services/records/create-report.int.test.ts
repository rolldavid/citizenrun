import type { Db, Tx } from '@citizenrun/db';
import { insertElection, insertRecordReport } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { RecordReportReason } from '@citizenrun/shared';
import { disputeDue } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertReportAndHold, prepareReport } from './create-report.ts';
import type { PreparedReport } from './create-report.ts';
import { resolveTarget } from './targets.ts';
import type { ResolvedTarget } from './targets.ts';
import { insertRecordFixture } from './testing/record-fixture.ts';
import type { RecordFixture } from './testing/record-fixture.ts';

// The report core for record targets (E-REC-05 steps 4 to 7, L-record-hold): one hold per measure,
// one per vote, the 30-day guard and the measure's clock, on the shared record fixture.

const RECORD_ON: RecordContext = {
  switches: { fundingOn: true, recordsOn: true, topicLinesOn: true },
  scopeRules: new Map([['US', { lists: 'on', directions: 'on' }]]),
  moneyScopes: new Map([['federal', { loadedCycles: [2026], topicLinesLive: true }]]),
};
const NOW = new Date('2026-10-02T15:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const CLERK_PAGE = 'https://clerk.house.gov/Votes/2025101';
const OTHER_PAGE = 'https://www.congress.gov/bill/200th-congress/house-bill/1/text';

let testApp: TestApp;
let db: Db;
let f: RecordFixture;

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
  f = await insertRecordFixture(db);
});

function measure(index: number) {
  const found = f.measures[index];
  if (found === undefined) {
    throw new Error('no such fixture measure');
  }
  return found;
}

async function target(targetType: string, targetKey: string): Promise<ResolvedTarget> {
  const resolved = await resolveTarget(db, RECORD_ON, { targetType, targetKey });
  if (resolved === null || !resolved.shows) {
    throw new Error(`expected ${targetType} to show`);
  }
  return resolved;
}

type Report = {
  target: ResolvedTarget;
  reason?: RecordReportReason;
  sourceUrl?: string;
  measureKey?: string | null;
};

async function prepareIn(tx: Tx, r: Report, now = NOW): Promise<PreparedReport> {
  const prepared = await prepareReport(tx, {
    target: r.target,
    reason: r.reason ?? 'wrong_value',
    sourceUrl: r.sourceUrl ?? CLERK_PAGE,
    measureKey: r.measureKey ?? null,
    now,
  });
  if (!prepared.ok) {
    throw new Error(`refused: ${prepared.code}`);
  }
  return prepared.report;
}

async function insertIn(tx: Tx, r: Report, report: PreparedReport) {
  const id = newId();
  const { held } = await insertReportAndHold(tx, {
    id,
    channel: 'app',
    reporterId: null,
    removalRequestId: null,
    target: r.target,
    reason: r.reason ?? 'wrong_value',
    note: null,
    report,
  });
  return { id, held, decision: report.decision.kind };
}

function report(r: Report) {
  return db.transaction(async (tx) => insertIn(tx, r, await prepareIn(tx, r)));
}

function decide(r: Report, now = NOW) {
  return db.transaction(async (tx) =>
    prepareReport(tx, {
      target: r.target,
      reason: r.reason ?? 'wrong_value',
      sourceUrl: r.sourceUrl ?? CLERK_PAGE,
      measureKey: r.measureKey ?? null,
      now,
    }),
  );
}

type HoldDbRow = {
  report_id: string | null;
  target_type: string;
  target_key: string;
  target_id: string | null;
  person_id: string | null;
  issue_id: string | null;
  measure_id: string | null;
};

function activeHolds(): Promise<HoldDbRow[]> {
  return db.execute<HoldDbRow>(
    sql`select report_id, target_type, target_key, target_id, person_id, issue_id, measure_id
        from record_holds where status = 'active' order by created_at, id`,
    'objects',
  );
}

async function reportRow(id: string) {
  const [row] = await db.execute<{
    target_type: string;
    target_key: string;
    target_id: string | null;
    person_id: string | null;
    issue_id: string | null;
    measure_id: string | null;
  }>(
    sql`select target_type, target_key, target_id, person_id, issue_id, measure_id
        from record_reports where id = ${id}::uuid`,
    'objects',
  );
  return row;
}

async function rollCallId(key: string): Promise<string> {
  const [row] = await db.execute<{ id: string }>(
    sql`select id from roll_calls where source_key = ${key}`,
    'objects',
  );
  return row?.id ?? '';
}

/** A report on the measure rejected `days` days before NOW, citing `sourceUrl`. */
function rejectedReport(days: number, sourceUrl: string) {
  const m = measure(0);
  return insertRecordReport(db, {
    targetType: 'measure_label',
    targetKey: m.key,
    targetId: m.id,
    measureId: m.id,
    sourceUrl,
    sourceHost: 'clerk.house.gov',
    status: 'rejected',
    resolution: null,
    decidedAt: new Date(NOW.getTime() - days * DAY_MS),
  });
}

describe('prepareReport and insertReportAndHold', () => {
  it('a label report holds the measure with its measure id', async () => {
    const m = measure(0);
    const label = await target('measure_label', m.key);
    const { id, held, decision } = await report({ target: label });
    expect({ held, decision }).toEqual({ held: true, decision: 'hold' });
    expect(await reportRow(id)).toEqual({
      target_type: 'measure_label',
      target_key: m.key,
      target_id: m.id,
      person_id: null,
      issue_id: f.issueId,
      measure_id: m.id,
    });
    expect(await activeHolds()).toEqual([
      {
        report_id: id,
        target_type: 'measure_label',
        target_key: m.key,
        target_id: m.id,
        person_id: null,
        issue_id: null,
        measure_id: m.id,
      },
    ]);
  });

  it("a vote report holds the vote and records the measure, the report and its hold carrying the roll call's id as target_id and the voter as person_id", async () => {
    const m = measure(0);
    const key = `${m.rollCallKey}|${f.member.key}`;
    const vote = await target('member_vote', key);
    const { id, held } = await report({ target: vote, reason: 'wrong_person' });
    expect(held).toBe(true);
    const roll = await rollCallId(m.rollCallKey);
    expect(await reportRow(id)).toEqual({
      target_type: 'member_vote',
      target_key: key,
      target_id: roll,
      person_id: f.member.id,
      issue_id: f.issueId,
      measure_id: m.id,
    });
    expect(await activeHolds()).toEqual([
      {
        report_id: id,
        target_type: 'member_vote',
        target_key: key,
        target_id: roll,
        person_id: f.member.id,
        issue_id: null,
        measure_id: m.id,
      },
    ]);
  });

  it('a claim report naming a measure of its evidence holds the measure', async () => {
    const m = measure(1);
    const claim = await target('claim', f.claimKeys.member);
    const { id, held } = await report({ target: claim, measureKey: m.key });
    expect(held).toBe(true);
    expect(await reportRow(id)).toMatchObject({
      target_type: 'claim',
      target_key: f.claimKeys.member,
      person_id: f.member.id,
      measure_id: m.id,
    });
    expect(await activeHolds()).toEqual([
      {
        report_id: id,
        target_type: 'measure_label',
        target_key: m.key,
        target_id: m.id,
        person_id: null,
        issue_id: null,
        measure_id: m.id,
      },
    ]);
  });

  it('a claim report naming another measure queues', async () => {
    const claim = await target('claim', f.claimKeys.member);
    const { id, held, decision } = await report({ target: claim, measureKey: f.largerMeasureKey });
    expect({ held, decision }).toEqual({ held: false, decision: 'queue' });
    expect((await reportRow(id))?.measure_id).toBeNull();
    const none = await report({ target: claim, measureKey: null });
    expect(none.decision).toBe('queue');
    expect(await activeHolds()).toEqual([]);
  });

  it('a measure rejected 29 days ago with the same page is refused, a different page is held, 31 days ago is held', async () => {
    const label = await target('measure_label', measure(0).key);
    const rejected = await rejectedReport(29, CLERK_PAGE);
    // The same page with a trailing slash and a fragment, its host in capitals, is the same page.
    for (const sourceUrl of [
      CLERK_PAGE,
      `${CLERK_PAGE}/`,
      `${CLERK_PAGE}#vote`,
      'https://CLERK.house.gov/Votes/2025101/',
    ]) {
      expect(await decide({ target: label, sourceUrl })).toEqual({
        ok: false,
        code: 'measure_recently_reviewed',
      });
    }
    // A claim naming the measure meets the same guard.
    const claim = await target('claim', f.claimKeys.member);
    expect(await decide({ target: claim, measureKey: measure(0).key })).toEqual({
      ok: false,
      code: 'measure_recently_reviewed',
    });
    const other = await decide({ target: label, sourceUrl: OTHER_PAGE });
    expect(other.ok && other.report.decision.kind).toBe('hold');
    await db.execute(
      sql`update record_reports set decided_at = ${new Date(NOW.getTime() - 31 * DAY_MS).toISOString()}::timestamptz
          where id = ${rejected.id}::uuid`,
    );
    const later = await decide({ target: label });
    expect(later.ok && later.report.decision.kind).toBe('hold');
  });

  it('a second report on a held measure joins', async () => {
    const label = await target('measure_label', measure(0).key);
    const first = await report({ target: label });
    const second = await report({ target: label, sourceUrl: OTHER_PAGE });
    expect(first.decision).toBe('hold');
    expect(second).toMatchObject({ held: true, decision: 'join' });
    // A claim naming the held measure joins its hold too.
    const claim = await target('claim', f.claimKeys.other);
    expect(await report({ target: claim, measureKey: measure(0).key })).toMatchObject({
      held: true,
      decision: 'join',
    });
    const holds = await activeHolds();
    expect(holds).toHaveLength(1);
    expect(holds[0]?.report_id).toBe(first.id);
  });

  it('two concurrent inserts make one hold', async () => {
    const m = measure(0);
    const label = await target('measure_label', m.key);
    const claim = await target('claim', f.claimKeys.member);
    let arrived = 0;
    let release: () => void = () => undefined;
    const bothPrepared = new Promise<void>((resolve) => {
      release = resolve;
    });
    const race = (r: Report) =>
      db.transaction(async (tx) => {
        const prepared = await prepareIn(tx, r);
        arrived += 1;
        if (arrived === 2) {
          release();
        }
        await bothPrepared;
        return insertIn(tx, r, prepared);
      });
    const results = await Promise.all([
      race({ target: label }),
      race({ target: claim, measureKey: m.key }),
    ]);
    // Both decided to hold before either wrote; the index turned the second into a join.
    expect(results.map((r) => r.decision)).toEqual(['hold', 'hold']);
    expect(results.every((r) => r.held)).toBe(true);
    const holds = await activeHolds();
    expect(holds).toHaveLength(1);
    expect(holds[0]).toMatchObject({ target_type: 'measure_label', target_key: m.key });
    const [reports] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from record_reports`,
      'objects',
    );
    expect(reports?.n).toBe(2);
  });

  it('a vote report and a label report on one measure make one member_vote hold and one measure_label hold', async () => {
    const m = measure(2);
    await report({ target: await target('member_vote', `${m.rollCallKey}|${f.member.key}`) });
    await report({ target: await target('measure_label', m.key) });
    const holds = await activeHolds();
    expect(holds.map((hold) => hold.target_type).sort()).toEqual(['measure_label', 'member_vote']);
    expect(holds.every((hold) => hold.measure_id === m.id)).toBe(true);
  });

  it("the measure clock gives 2 business days inside 60 days of an election of the body's offices", async () => {
    const label = await target('measure_label', measure(0).key);
    const outside = await decide({ target: label });
    expect(outside.ok && outside.report.electionWindow).toBe(false);
    await insertElection(db, { officeId: f.officeId, electionDate: '2026-11-03' });
    const inside = await decide({ target: label });
    if (!inside.ok) {
      throw new Error('expected a hold');
    }
    expect(inside.report.electionWindow).toBe(true);
    // Friday 2 October plus 2 business days is Tuesday 6 October.
    expect(inside.report.dueAt.toISOString()).toBe('2026-10-06T15:00:00.000Z');
    expect(inside.report.dueAt).toEqual(
      disputeDue(NOW, [{ date: '2026-11-03', zone: null }]).dueAt,
    );
  });
});
