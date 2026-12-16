import type { Db } from '@citizenrun/db';
import {
  captureStatements,
  insertIssueFamily,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPersonQuote,
  insertRecordHold,
  insertRecordOverride,
  setOfficeIssues,
} from '@citizenrun/db/testing';
import { ISSUE_IDS, newId, WinRecordPartSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache } from '../records/context.ts';
import { insertRecordFixture, turnRecordSwitches } from '../records/testing/record-fixture.ts';
import type { RecordFixture } from '../records/testing/record-fixture.ts';
import { winIssueIds } from './get-office.ts';
import type { HolderUpNextRef } from './win-path-money.ts';
import { buildWinLineRecord, buildWinPathRecord } from './win-path-record.ts';

// The record part of the win path and the card line's record item (D-943, D-948): the same rows
// the person's Record section shows on the viewer's issues, under its switches, holds and
// overrides, read in one batch.

const WEBSITE = 'https://fixture.example.test/zz';
const SECOND_ISSUE = ISSUE_IDS[1];

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  db = testApp.deps.db;
});

function now(): Date {
  return testApp.deps.clock.now();
}

function holderOf(person: { id: string; slug: string }, name: string): HolderUpNextRef {
  return { personId: person.id, slug: person.slug, name, cashOnHandCents: null, cashAsOf: null };
}

async function fixture(stage: 'listed' | 'directed'): Promise<RecordFixture> {
  const f = await insertRecordFixture(
    db,
    stage === 'listed' ? { stage: 'listed', auditStatus: 'none' } : {},
  );
  await db.execute(
    sql`update jurisdictions set website = ${WEBSITE}
        where id = (select jurisdiction_id from offices where id = ${f.officeId}::uuid)`,
  );
  return f;
}

async function recordsOn(directed = false): Promise<void> {
  await turnRecordSwitches(db, testApp.deps.clock, {
    records: true,
    lists: { US: 'on' },
    directions: directed ? ['US'] : [],
  });
}

function partFor(f: RecordFixture, viewerIssueIds: readonly string[], publicPage = false) {
  return buildWinPathRecord(testApp.deps, {
    officeId: f.officeId,
    holdersUpNext: [holderOf(f.member, 'Fixture Member A')],
    viewerIssueIds,
    publicPage,
    now: now(),
  });
}

async function measureIdOf(key: string): Promise<string> {
  const [row] = await db.execute<{ id: string }>(
    sql`select id from measures where source_key = ${key}`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('no measure');
  }
  return row.id;
}

/** A hold on the fixture member's vote on the fixture measure at `index`. */
async function holdVote(f: RecordFixture, index: number): Promise<void> {
  const measure = f.measures[index];
  if (measure === undefined) {
    throw new Error('no measure');
  }
  await insertRecordHold(db, {
    targetType: 'member_vote',
    targetKey: `${measure.rollCallKey}|${f.member.key}`,
    personId: f.member.id,
    measureId: measure.id,
  });
}

describe('buildWinPathRecord', () => {
  it('records_on off gives not_shown', async () => {
    const f = await fixture('listed');
    const part = await partFor(f, [f.issueId]);
    expect(part).toEqual({
      status: 'not_shown',
      personId: null,
      name: null,
      topics: [],
      recordHref: null,
      checkUrl: null,
    });
  });

  it('a scope with lists off gives not_shown', async () => {
    const f = await fixture('listed');
    await turnRecordSwitches(db, testApp.deps.clock, { records: true, lists: { US: 'off' } });
    expect((await partFor(f, [f.issueId])).status).toBe('not_shown');
  });

  it('a listed body gives counts []', async () => {
    const f = await fixture('listed');
    await recordsOn();
    const part = await partFor(f, [f.issueId]);
    expect(WinRecordPartSchema.parse(part)).toEqual(part);
    expect(part).toMatchObject({
      status: 'known',
      personId: f.member.id,
      name: 'Fixture Member A',
      recordHref: `/c/${f.member.slug}/record`,
      checkUrl: WEBSITE,
    });
    expect(part.topics).toHaveLength(1);
    const topic = part.topics[0];
    expect(topic).toMatchObject({
      issueId: f.issueId,
      topicName: 'Fixture housing topic',
      stage: 'listed',
      counts: [],
      // Six advancing measures, the larger bill and the procedural vote; never the title-only one.
      listedCount: 8,
      votesHref: `/c/${f.member.slug}/record/${f.issueId}`,
      positionSummary: null,
    });
    expect(topic?.latest.map((row) => [row.kind, row.date, row.option])).toEqual([
      ['vote', '2025-04-01', 'yes'],
      ['vote', '2025-03-15', 'yes'],
      ['vote', '2025-03-14', 'yes'],
    ]);
    const newest = f.measures[5];
    expect(topic?.latest[1]?.itemUrl).toBe(
      `/c/${f.member.slug}/record/${f.issueId}?vote=${encodeURIComponent(newest?.rollCallKey ?? '')}`,
    );
    expect(topic?.latest[1]?.links.map((link) => link.kind)).toEqual(['roll_call', 'measure']);
    expect(topic?.ownWords).toMatchObject({ pageDate: '2026-01-15' });
    expect(topic?.ownWords?.sourceUrl).toMatch(/^https:\/\//);
  });

  it('a directed body gives the family lines', async () => {
    const f = await fixture('directed');
    await recordsOn(true);
    const part = await partFor(f, [f.issueId]);
    const topic = part.topics[0];
    expect(topic?.stage).toBe('directed');
    expect(topic?.counts.map((count) => count.familyId)).toEqual([f.familyKey]);
    expect(topic?.counts[0]?.lines.length).toBeGreaterThan(0);

    // With the directions rule off the same body is shown listed, and no line leaves it.
    await turnRecordSwitches(db, testApp.deps.clock, { lists: { US: 'on' } });
    await db.execute(sql`update record_scope_rules set directions = 'off' where scope = 'US'`);
    testApp.deps.clock.advance(30_000);
    const listed = (await partFor(f, [f.issueId])).topics[0];
    expect(listed?.stage).toBe('listed');
    expect(listed?.counts).toEqual([]);
  });

  it('a held member vote is left out and an override in force is applied', async () => {
    const f = await fixture('listed');
    await recordsOn();
    await holdVote(f, 5);
    const overridden = f.measures[4];
    await insertRecordOverride(db, {
      targetType: 'member_vote',
      targetKey: `${overridden?.rollCallKey ?? ''}|${f.member.key}`,
      targetId: newId(),
      personId: f.member.id,
      measureId: overridden?.id ?? null,
      action: 'set',
      value: { target_type: 'member_vote', action: 'set', option: 'no' },
    });
    const topic = (await partFor(f, [f.issueId])).topics[0];
    expect(topic?.latest.map((row) => [row.date, row.option])).toEqual([
      ['2025-04-01', 'yes'],
      ['2025-03-14', 'no'],
      ['2025-03-13', 'yes'],
    ]);
    // What is listed still counts the held row, as the Record section lists it.
    expect(topic?.listedCount).toBe(8);
  });

  it("logged out uses the office's impact issue", async () => {
    const f = await fixture('listed');
    await recordsOn();
    await setOfficeIssues(db, f.officeId, [
      { issueId: SECOND_ISSUE, relevance: 1 },
      { issueId: f.issueId, relevance: 3 },
    ]);
    const issues = winIssueIds({ impactMode: 'single_issue', impactIssueId: f.issueId }, []);
    expect((await partFor(f, issues)).topics.map((topic) => topic.issueId)).toEqual([f.issueId]);
    // The card line with no viewer reads the office's strongest issue itself.
    const items = await buildWinLineRecord(testApp.deps, {
      offices: [{ officeId: f.officeId, holder: holderOf(f.member, 'Fixture Member A') }],
      viewerIssueIds: [],
      publicPage: false,
      now: now(),
    });
    expect(items.get(f.officeId)?.issueId).toBe(f.issueId);
  });

  it("the viewer's starred issue comes first", async () => {
    const f = await fixture('listed');
    await recordsOn();
    await insertIssueFamily(db, { issueId: SECOND_ISSUE, issueTopicName: 'Fixture second topic' });
    await insertPersonQuote(db, {
      person: { id: f.member.id, sourceKey: f.member.key },
      issueId: SECOND_ISSUE,
    });
    const sorts = await db.execute<{ id: string; sort: number }>(
      sql`select id, sort from issues where id in (${f.issueId}, ${SECOND_ISSUE})`,
      'objects',
    );
    const sortOf = (id: string): number => sorts.find((row) => row.id === id)?.sort ?? 0;
    const picks = (starred: string) =>
      [f.issueId, SECOND_ISSUE].map((issueId) => ({
        issueId,
        starred: issueId === starred,
        sort: sortOf(issueId),
      }));
    const summary = { impactMode: 'personal', impactIssueId: null } as const;
    const second = await partFor(f, winIssueIds(summary, picks(SECOND_ISSUE)));
    expect(second.topics.map((topic) => topic.issueId)).toEqual([SECOND_ISSUE, f.issueId]);
    expect(second.topics[0]).toMatchObject({ topicName: 'Fixture second topic', listedCount: 0 });
    const first = await partFor(f, winIssueIds(summary, picks(f.issueId)));
    expect(first.topics.map((topic) => topic.issueId)).toEqual([f.issueId, SECOND_ISSUE]);
  });

  it("no holder up next is not_known with the jurisdiction's website", async () => {
    const f = await fixture('listed');
    await recordsOn();
    const part = await buildWinPathRecord(testApp.deps, {
      officeId: f.officeId,
      holdersUpNext: [],
      viewerIssueIds: [f.issueId],
      publicPage: false,
      now: now(),
    });
    expect(part).toEqual({
      status: 'not_known',
      personId: null,
      name: null,
      topics: [],
      recordHref: null,
      checkUrl: WEBSITE,
    });
  });

  it('a holder with nothing on the issue is not_known', async () => {
    const f = await fixture('listed');
    await recordsOn();
    const part = await partFor(f, [SECOND_ISSUE]);
    expect(part).toMatchObject({ status: 'not_known', topics: [], checkUrl: WEBSITE });
  });

  it('the public page equals the logged-out read', async () => {
    const f = await fixture('listed');
    await recordsOn();
    await setOfficeIssues(db, f.officeId, [{ issueId: f.issueId, relevance: 3 }]);
    const issues = winIssueIds({ impactMode: 'single_issue', impactIssueId: f.issueId }, []);
    expect(await partFor(f, issues, true)).toEqual(await partFor(f, issues, false));
    const offices = [{ officeId: f.officeId, holder: holderOf(f.member, 'Fixture Member A') }];
    const publicItems = await buildWinLineRecord(testApp.deps, {
      offices,
      viewerIssueIds: [SECOND_ISSUE],
      publicPage: true,
      now: now(),
    });
    const loggedOut = await buildWinLineRecord(testApp.deps, {
      offices,
      viewerIssueIds: [],
      publicPage: false,
      now: now(),
    });
    expect(publicItems).toEqual(loggedOut);
    expect(loggedOut.get(f.officeId)).not.toBeNull();
  });
});

describe('buildWinLineRecord', () => {
  it('records_on off shows no item and reads no record table', async () => {
    const f = await fixture('listed');
    const { result, statements } = await captureStatements(() =>
      buildWinLineRecord(testApp.deps, {
        offices: [{ officeId: f.officeId, holder: holderOf(f.member, 'Fixture Member A') }],
        viewerIssueIds: [f.issueId],
        publicPage: false,
        now: now(),
      }),
    );
    expect(result.size).toBe(0);
    expect(statements.filter((text) => /record_|member_votes|measure/.test(text))).toEqual([]);
  });

  it('the card line gives one record item per office from one read', async () => {
    const f = await fixture('listed');
    await recordsOn();
    const zz = await db.execute<{ jurisdiction_id: string }>(
      sql`select jurisdiction_id from offices where id = ${f.officeId}::uuid`,
      'objects',
    );
    const jurisdictionId = zz[0]?.jurisdiction_id ?? '';
    const offices = [
      { officeId: f.officeId, holder: holderOf(f.member, 'Fixture Member A') },
      { officeId: f.officeId, holder: holderOf(f.other, 'Fixture Member B') },
    ];
    const office2 = await insertOffice(db, { jurisdictionId, officeTypeId: 'us-house' });
    const office3 = await insertOffice(db, { jurisdictionId, officeTypeId: 'us-house' });
    const third = await insertPerson(db, { name: 'Fixture Member D' });
    await insertOfficeholder(db, { personId: third.id, officeId: office3.id });
    const page = [
      offices[0],
      { officeId: office2.id, holder: offices[1]?.holder ?? null },
      { officeId: office3.id, holder: holderOf(third, 'Fixture Member D') },
      { officeId: newId(), holder: null },
    ].flatMap((office) => (office === undefined ? [] : [office]));
    const input = (list: typeof page) => ({
      offices: list,
      viewerIssueIds: [f.issueId],
      publicPage: false,
      now: now(),
    });
    // The switches and scope rules are read once per 30 seconds; read them before counting.
    await buildWinLineRecord(testApp.deps, input(page.slice(0, 1)));
    const one = await captureStatements(() =>
      buildWinLineRecord(testApp.deps, input(page.slice(0, 1))),
    );
    const three = await captureStatements(() => buildWinLineRecord(testApp.deps, input(page)));
    expect(three.statements.length).toBe(one.statements.length);
    const marked = (statements: readonly string[]) =>
      statements.filter((text) => text.trimStart().startsWith('/* win-path-record */'));
    expect(marked(three.statements)).toHaveLength(2);
    expect(marked(one.statements)).toHaveLength(2);

    const items = three.result;
    expect(items.get(f.officeId)).toMatchObject({
      personId: f.member.id,
      name: 'Fixture Member A',
      issueId: f.issueId,
      topicName: 'Fixture housing topic',
      listedCount: 8,
      latest: { kind: 'vote', option: 'yes', date: '2025-04-01' },
    });
    expect(items.get(f.officeId)?.proof.sourceUrl).toMatch(/^https:\/\//);
    expect(items.get(f.officeId)?.proof.checkedAt).not.toBeNull();
    expect(items.get(office2.id)).toMatchObject({ personId: f.other.id, listedCount: 8 });
    // A shown holder with nothing listed is known to have nothing: null, in the map.
    expect(items.has(office3.id)).toBe(true);
    expect(items.get(office3.id)).toBeNull();
    // An office with no holder up next shows no item.
    expect(items.size).toBe(3);
  });

  it('a holder whose listed votes on the issue are all held shows no item and is not "not known"', async () => {
    const f = await fixture('listed');
    await recordsOn();
    const measures = await db.execute<{ id: string; source_key: string }>(
      sql`select distinct m.id, m.source_key
          from measures m
          join measure_labels l on l.measure_id = m.id
          where l.issue_id = ${f.issueId}`,
      'objects',
    );
    expect(measures.length).toBeGreaterThan(0);
    for (const measure of measures) {
      await insertRecordHold(db, {
        targetType: 'measure_label',
        targetKey: measure.source_key,
        measureId: measure.id,
      });
    }
    const items = await buildWinLineRecord(testApp.deps, {
      offices: [{ officeId: f.officeId, holder: holderOf(f.member, 'Fixture Member A') }],
      viewerIssueIds: [f.issueId],
      publicPage: false,
      now: now(),
    });
    // Held, not unknown: the office is left out of the map, so its line lists no record (A1).
    expect(items.has(f.officeId)).toBe(false);
  });

  it('a held vote is absent from the card line and the part', async () => {
    const f = await fixture('listed');
    await recordsOn();
    const measureId = await measureIdOf(f.largerMeasureKey);
    await insertRecordHold(db, {
      targetType: 'measure_label',
      targetKey: f.largerMeasureKey,
      measureId,
    });
    const holder = holderOf(f.member, 'Fixture Member A');
    const items = await buildWinLineRecord(testApp.deps, {
      offices: [{ officeId: f.officeId, holder }],
      viewerIssueIds: [f.issueId],
      publicPage: false,
      now: now(),
    });
    expect(items.get(f.officeId)?.latest?.date).toBe('2025-03-15');
    const topic = (await partFor(f, [f.issueId])).topics[0];
    expect(topic?.latest.map((row) => row.date)).toEqual([
      '2025-03-15',
      '2025-03-14',
      '2025-03-13',
    ]);
    expect(JSON.stringify(topic)).not.toContain('2025-04-01');
  });
});
