import type { Db } from '@citizenrun/db';
import {
  insertMeasure,
  insertMeasureLabel,
  insertMeasureVersion,
  insertMemberVote,
  insertRateCounter,
  insertRecordHold,
  insertRecordOverride,
  insertRollCall,
} from '@citizenrun/db/testing';
import type { NewRollCallRow } from '@citizenrun/db/records';
import { ISSUE_IDS, RecordVoteRowPageSchema } from '@citizenrun/shared';
import type { MemberVoteOption, RecordVoteRow, RecordVoteRowPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  invalidFields,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache, resolveRecordContext } from '../../services/records/context.ts';
import {
  insertM16RecordFixture,
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type {
  M16RecordFixture,
  RecordFixture,
} from '../../services/records/testing/record-fixture.ts';
import { buildVoteRowsPage } from '../../services/records/votes.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-REC-02: TEST-api-REC for GET /v1/people/:id/record/:issueId/votes.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
/** record.read: 600 a minute per signed-in user. */
const RECORD_READS_PER_MINUTE = 600;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';

let testApp: TestApp;
let db: Db;
let f: RecordFixture;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
});

async function on(
  s: { directions?: readonly string[]; lists?: Record<string, 'on' | 'off'> } = {},
): Promise<void> {
  await turnRecordSwitches(db, testApp.deps.clock, { records: true, ...s });
  resetRecordContextCache();
}

function get(
  personId: string,
  query = '',
  options: TestRequestOptions = {},
  issueId: string = f.issueId,
): Promise<TestResponse> {
  return testApp.request.get(`/v1/people/${personId}/record/${issueId}/votes${query}`, options);
}

async function page(personId: string, query = ''): Promise<RecordVoteRowPage> {
  return RecordVoteRowPageSchema.parse(await okBody(await get(personId, query)));
}

function measure(index: number) {
  const found = f.measures[index];
  if (found === undefined) {
    throw new Error('no such measure');
  }
  return found;
}

function rowOf(rows: readonly RecordVoteRow[], rollCallKey: string): RecordVoteRow {
  const row = rows.find((item) => item.rollCallKey === rollCallKey);
  if (row === undefined) {
    throw new Error(`no row ${rollCallKey}`);
  }
  return row;
}

function memberRef() {
  return { id: f.member.id, sourceKey: f.member.key };
}

/** The fixture's family, as a label factory takes it. */
async function familyRef() {
  const rows = await db.execute<{ id: string }>(
    sql`select id from issue_families where source_key = ${f.familyKey}`,
    'objects',
  );
  const id = rows[0]?.id;
  if (id === undefined) {
    throw new Error('no family');
  }
  return { id, sourceKey: f.familyKey, issueId: f.issueId };
}

/**
 * A new audited, clean measure of the fixture body on the fixture's family, with a roll call on its
 * version and the member's vote; `textBasis` sets the version's text.
 */
async function labelledVote(
  options: {
    textBasis?: 'whole' | 'abstract' | 'capped' | 'title';
    rollCall?: Partial<NewRollCallRow>;
    option?: MemberVoteOption;
  } = {},
) {
  const m = await insertMeasure(db, { bodyId: f.bodyId });
  const measureRef = { id: m.id, sourceKey: m.sourceKey };
  const version = await insertMeasureVersion(db, {
    measure: measureRef,
    textBasis: options.textBasis ?? 'whole',
  });
  await insertMeasureLabel(db, {
    version: { id: version.id, sourceKey: version.sourceKey, measureId: m.id },
    family: await familyRef(),
    status: 'audited',
    auditedOn: '2026-06-01',
  });
  const rollCall = await insertRollCall(db, {
    body: { id: f.bodyId, sourceKey: f.bodyKey },
    measure: measureRef,
    version: { id: version.id, sourceKey: version.sourceKey },
    voteDate: '2025-06-01',
    ...options.rollCall,
  });
  await insertMemberVote(db, {
    rollCall: { id: rollCall.id, measureVersionId: version.id },
    person: memberRef(),
    option: options.option ?? 'yes',
  });
  return { measure: m, version, rollCall };
}

async function holdMeasure(index: number): Promise<void> {
  const m = measure(index);
  await insertRecordHold(db, {
    targetType: 'measure_label',
    targetKey: m.key,
    targetId: m.id,
    measureId: m.id,
  });
}

describe('GET /v1/people/:id/record/:issueId/votes', () => {
  beforeEach(async () => {
    f = await insertRecordFixture(db);
  });

  it('ok', async () => {
    await on({ directions: ['US'] });
    const body = await page(f.member.id);
    // Six passage rows and the procedural row; the larger bill is in its own group.
    expect(body.items).toHaveLength(7);
    const row = rowOf(body.items, measure(0).rollCallKey);
    expect(row).toMatchObject({
      bodyKey: 'us-house',
      date: '2025-03-10',
      measure: { key: measure(0).key, slug: measure(0).slug },
      motion: 'On passage',
      kind: 'passage',
      plainWords: null,
      option: 'yes',
      tallies: { yes: 60, no: 40, present: null, notVoting: null },
      partyTallies: null,
      result: 'Passed',
      contest: 'contested',
      counted: true,
      notCountedReason: null,
      group: 'votes',
      textChanged: false,
      localLine: null,
      underReview: false,
    });
    expect(row.label).toMatchObject({
      status: 'audited',
      issueId: f.issueId,
      familyId: f.familyKey,
      method: 'two_pass',
      confidence: 'medium',
      effect: { template: 'record.effect', values: { phrase: 'expand fixture housing' } },
    });
    const voteKey = `${measure(0).rollCallKey}|${f.member.key}`;
    expect(row.reportTargets).toEqual([
      { targetType: 'member_vote', targetKey: voteKey },
      { targetType: 'measure_label', targetKey: measure(0).key },
    ]);
    expect(row.links.map((link) => link.kind)).toEqual(['roll_call', 'measure']);
    expect(row.itemUrl).toBe(
      `/c/${f.member.slug}/record/${f.issueId}?vote=${encodeURIComponent(measure(0).rollCallKey)}`,
    );
  });

  it('rejects invalid input', async () => {
    await on();
    expect(await invalidFields(await get('not-a-uuid'))).toContain('id');
    expect(await invalidFields(await get(f.member.id, '?group=other'))).toContain('group');
    expect(await invalidFields(await get(f.member.id, '?limit=0'))).toContain('limit');
    expect(await invalidFields(await get(f.member.id, '?limit=51'))).toContain('limit');
  });

  it('envelope on every error', async () => {
    await on();
    await expectEnvelope(await get('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await get(f.member.id, '?cursor=@@'), 'invalid_cursor');
    await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
  });

  it('allows logged-out reads', async () => {
    await on();
    expect((await get(f.member.id)).status).toBe(200);
  });

  it('hides what the viewer may not see', async () => {
    await on({ directions: ['US'] });
    const { auth } = await viewerAuth(testApp);
    const body = RecordVoteRowPageSchema.parse(await okBody(await get(f.member.id, '', { auth })));
    // Only the member's own votes are listed: no other member's vote key.
    for (const row of body.items) {
      expect(row.reportTargets[0]?.targetKey.endsWith(`|${f.member.key}`)).toBe(true);
    }
    expect(JSON.stringify(body)).not.toContain(f.other.key);
  });

  it('rate-limited', async () => {
    await on();
    const { userId, auth } = await viewerAuth(testApp);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(db, {
      key: `u:${userId}:record_read:1m`,
      windowStart,
      count: RECORD_READS_PER_MINUTE,
    });
    const response = await get(f.member.id, '', { auth });
    await expectEnvelope(response, 'rate_limited');
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('pages with cursors', async () => {
    await on();
    const first = await page(f.member.id, '?limit=3');
    expect(first.items).toHaveLength(3);
    expect(first.nextCursor).not.toBeNull();
    const second = await page(f.member.id, `?limit=3&cursor=${first.nextCursor ?? ''}`);
    const third = await page(f.member.id, `?limit=3&cursor=${second.nextCursor ?? ''}`);
    expect(third.nextCursor).toBeNull();
    const all = await page(f.member.id, '?limit=50');
    expect([...first.items, ...second.items, ...third.items].map((row) => row.rollCallKey)).toEqual(
      all.items.map((row) => row.rollCallKey),
    );
    await expectEnvelope(await get(f.member.id, '?cursor=eyJ4IjoxfQ'), 'invalid_cursor');
  });

  it('switch off is 404 with the body of an unknown id', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    const off = await expectEnvelope(await get(f.member.id), 'not_found');
    const unknown = await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
    expect(off).toEqual(unknown);
  });

  it('no-store on a 200 and on a 404', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    await expectEnvelope(await get(f.member.id), 'not_found');
    await on();
    await okBody(await get(f.member.id));
  });

  it('no forbidden key', async () => {
    await on({ directions: ['US'] });
    await page(f.member.id);
    await page(f.other.id, '?group=larger');
  });

  it('rows are newest first, then by roll call key, and page with the cursor', async () => {
    await on();
    // Two roll calls on one day: the lower key first.
    const late = await labelledVote({
      rollCall: { voteDate: '2025-08-01', sourceKey: 'house:200:1:9002' },
    });
    const early = await labelledVote({
      rollCall: { voteDate: '2025-08-01', sourceKey: 'house:200:1:9001' },
    });
    const all = await page(f.member.id, '?limit=50');
    const dates = all.items.map((row) => row.date);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(all.items.slice(0, 2).map((row) => row.rollCallKey)).toEqual([
      early.rollCall.sourceKey,
      late.rollCall.sourceKey,
    ]);
    const first = await page(f.member.id, '?limit=1');
    const second = await page(f.member.id, `?limit=1&cursor=${first.nextCursor ?? ''}`);
    expect(second.items.map((row) => row.rollCallKey)).toEqual([late.rollCall.sourceKey]);
  });

  it('a point-of-order row carries the stopped-measure words and no effect', async () => {
    await on({ directions: ['US'] });
    const { rollCall } = await labelledVote({
      rollCall: {
        kind: 'killing',
        yesRelation: 'stopped_measure',
        motionText: 'On the point of order',
        notCountedReason: 'motion_kind',
      },
    });
    const row = rowOf((await page(f.member.id, '?limit=50')).items, rollCall.sourceKey);
    expect(row.plainWords?.template).toBe('record.yes_stopped_measure');
    expect(row.label?.effect).toBeNull();
    expect(row.counted).toBe(false);
    expect(row.notCountedReason).toBe('motion_kind');
  });

  it('a lopsided vote is listed and marked lopsided', async () => {
    await on({ directions: ['US'] });
    const { rollCall } = await labelledVote({
      rollCall: {
        contest: 'lopsided',
        yesCount: 95,
        noCount: 5,
        notCountedReason: 'not_contested',
      },
    });
    const row = rowOf((await page(f.member.id, '?limit=50')).items, rollCall.sourceKey);
    expect(row.contest).toBe('lopsided');
    expect(row.counted).toBe(false);
    expect(row.notCountedReason).toBe('not_contested');
  });

  it('a capped-text label is listed with counted false and partial_text', async () => {
    await on({ directions: ['US'] });
    const { rollCall } = await labelledVote({ textBasis: 'capped' });
    const row = rowOf((await page(f.member.id, '?limit=50')).items, rollCall.sourceKey);
    expect(row.counted).toBe(false);
    expect(row.notCountedReason).toBe('partial_text');
    expect(row.label?.effect).toBeNull();
  });

  it('a held vote shows only the motion and under review', async () => {
    await on({ directions: ['US'] });
    const m = measure(0);
    await insertRecordHold(db, {
      targetType: 'member_vote',
      targetKey: `${m.rollCallKey}|${f.member.key}`,
      targetId: m.id,
      personId: f.member.id,
      measureId: m.id,
    });
    const row = rowOf((await page(f.member.id)).items, m.rollCallKey);
    expect(row.option).toBeNull();
    expect(row.label).toBeNull();
    expect(row.underReview).toBe(true);
    expect(row.motion).toBe('On passage');
    expect(row.tallies.yes).toBe(60);
    expect(row.reportTargets.map((target) => target.targetType)).toEqual(['member_vote']);
  });

  it("a held measure hides the label on every member's row and keeps each member's vote", async () => {
    await on({ directions: ['US'] });
    await holdMeasure(4);
    const m = measure(4);
    const member = rowOf((await page(f.member.id)).items, m.rollCallKey);
    const other = rowOf((await page(f.other.id)).items, m.rollCallKey);
    for (const [row, option] of [
      [member, 'yes'],
      [other, 'no'],
    ] as const) {
      expect(row.label).toBeNull();
      expect(row.option).toBe(option);
      expect(row.underReview).toBe(true);
      expect(row.counted).toBe(false);
    }
  });

  it('step one rows carry no effect and counted null', async () => {
    await on();
    const body = await page(f.member.id);
    for (const row of body.items) {
      expect(row.counted).toBeNull();
      expect(row.notCountedReason).toBeNull();
      expect(row.label?.effect ?? null).toBeNull();
    }
  });

  it('the larger group holds the mixed bills only', async () => {
    await on({ directions: ['US'] });
    const body = await page(f.member.id, '?group=larger');
    expect(body.items.map((row) => [row.measure.key, row.group])).toEqual([
      [f.largerMeasureKey, 'larger'],
    ]);
    expect(body.items[0]?.label?.effect).toBeNull();
    const votes = await page(f.member.id);
    expect(votes.items.every((row) => row.group === 'votes')).toBe(true);
  });

  it('a vote on a version with no label shows the newest label without an effect', async () => {
    await on({ directions: ['US'] });
    const { measure: m } = await labelledVote();
    const later = await insertMeasureVersion(db, {
      measure: { id: m.id, sourceKey: m.sourceKey },
      versionCode: 'eh',
      versionDate: '2025-09-01',
    });
    const rollCall = await insertRollCall(db, {
      body: { id: f.bodyId, sourceKey: f.bodyKey },
      measure: { id: m.id, sourceKey: m.sourceKey },
      version: { id: later.id, sourceKey: later.sourceKey },
      voteDate: '2025-09-10',
    });
    await insertMemberVote(db, {
      rollCall: { id: rollCall.id, measureVersionId: later.id },
      person: memberRef(),
    });
    const row = rowOf((await page(f.member.id, '?limit=50')).items, rollCall.sourceKey);
    expect(row.label).not.toBeNull();
    expect(row.label?.effect).toBeNull();
  });

  it('party tallies are sent as display names without the other count', async () => {
    await on();
    const m = measure(2);
    await db.execute(
      sql`update roll_calls
          set party_tallies = ${JSON.stringify([
            { party: 'democratic', yes: 10, no: 30, other: 2 },
            { party: 'republican', yes: 40, no: 5, other: 1 },
          ])}::jsonb
          where source_key = ${m.rollCallKey}`,
    );
    const row = rowOf((await page(f.member.id)).items, m.rollCallKey);
    expect(row.partyTallies).toEqual([
      { party: 'Democratic', yes: 10, no: 30 },
      { party: 'Republican', yes: 40, no: 5 },
    ]);
  });

  it('an unknown issue is 404', async () => {
    await on();
    // An id outside the reference list fails the request schema.
    await expectEnvelope(await get(f.member.id, '', {}, 'no-such-issue'), 'invalid_request');
    // An issue with no row of `issues` is 404 in the service.
    const ctx = await resolveRecordContext(testApp.deps, testApp.deps.clock.now());
    expect(
      await buildVoteRowsPage(db, ctx, {
        id: f.member.id,
        issueId: 'no-such-issue',
        bodyKey: null,
        group: 'votes',
        cursor: null,
        limit: 20,
      }),
    ).toBe('not_found');
    // A reference issue the person has no row on is an empty page.
    const other = ISSUE_IDS[3];
    const empty = RecordVoteRowPageSchema.parse(
      await okBody(await get(f.member.id, '', {}, other)),
    );
    expect(empty).toEqual({ items: [], nextCursor: null });
  });

  it('a body key not shown for the person is 404', async () => {
    await on();
    await expectEnvelope(await get(f.member.id, '?bodyKey=us-senate'), 'not_found');
    expect((await page(f.member.id, '?bodyKey=us-house')).items).toHaveLength(7);
  });

  it('an absence on a countable roll call is not counted and has no reason', async () => {
    await on({ directions: ['US'] });
    const m = measure(5);
    const rows = await db.execute<{ id: string }>(
      sql`select id from roll_calls where source_key = ${m.rollCallKey}`,
      'objects',
    );
    await insertMemberVote(db, {
      rollCall: { id: rows[0]?.id ?? '', measureVersionId: null },
      person: { id: f.other.id, sourceKey: f.other.key },
      option: 'not_voting',
    });
    const row = rowOf((await page(f.other.id)).items, m.rollCallKey);
    expect(row.option).toBe('not_voting');
    expect(row.counted).toBe(false);
    expect(row.notCountedReason).toBeNull();
  });

  it("a member vote override to present turns the row's option to present", async () => {
    await on({ directions: ['US'] });
    const m = measure(0);
    const value = { target_type: 'member_vote', action: 'set', option: 'present' };
    await insertRecordOverride(db, {
      targetType: 'member_vote',
      targetKey: `${m.rollCallKey}|${f.member.key}`,
      targetId: m.id,
      personId: f.member.id,
      measureId: m.id,
      action: 'set',
      value,
    });
    const row = rowOf((await page(f.member.id)).items, m.rollCallKey);
    expect(row.option).toBe('present');
    expect(row.counted).toBe(false);
    expect(row.label).not.toBeNull();
  });
});

describe('GET /v1/people/:id/record/:issueId/votes: local lists and earlier offices', () => {
  let m: M16RecordFixture;

  beforeEach(async () => {
    m = await insertM16RecordFixture(db);
    f = m;
  });

  async function zzOn(): Promise<void> {
    await on({ directions: ['US', 'ZZ'], lists: { US: 'on', ZZ: 'on' } });
  }

  function localMeasure(index: number) {
    const found = m.localMeasures[index];
    if (found === undefined) {
      throw new Error('no such local measure');
    }
    return found;
  }

  it('a local unanimous item reads approved', async () => {
    await zzOn();
    const row = rowOf((await page(m.councilMember.id)).items, m.localUnanimousRollCallKey);
    expect(row.contest).toBe('unanimous');
    expect(row.localLine).toEqual({
      template: 'record.approved_unanimous',
      values: { yes: 9, no: 0 },
    });
  });

  it('a local split item has no local line', async () => {
    await zzOn();
    const row = rowOf((await page(m.councilMember.id)).items, m.localSplitRollCallKey);
    expect(row.contest).toBe('contested');
    expect(row.localLine).toBeNull();
  });

  it('a local unanimous item that failed has none', async () => {
    const measure = localMeasure(1);
    const rollCall = await insertRollCall(db, {
      body: { id: m.localBodyId, sourceKey: m.localBodyKey },
      measure: { id: measure.id, sourceKey: measure.key },
      version: { id: measure.versionId, sourceKey: measure.versionKey },
      sourceKey: 'legistar:fixture-city:1003',
      voteDate: '2025-06-16',
      contest: 'unanimous',
      yesCount: 0,
      noCount: 9,
      result: 'Failed',
      passed: false,
      notCountedReason: 'not_contested',
    });
    await insertMemberVote(db, {
      rollCall: { id: rollCall.id, measureVersionId: null },
      person: { id: m.councilMember.id, sourceKey: m.councilMember.key },
      option: 'no',
    });
    await zzOn();
    const row = rowOf((await page(m.councilMember.id)).items, rollCall.sourceKey);
    expect(row.contest).toBe('unanimous');
    expect(row.localLine).toBeNull();
  });

  it('a state unanimous item has none', async () => {
    const earlier = m.earlierMeasures[0];
    if (earlier === undefined) {
      throw new Error('no earlier measure');
    }
    const rollCall = await insertRollCall(db, {
      body: { id: m.earlierBodyId, sourceKey: m.earlierBodyKey },
      measure: { id: earlier.id, sourceKey: earlier.key },
      measureVersionId: null,
      voteDate: '2021-04-01',
      contest: 'unanimous',
      yesCount: 30,
      noCount: 0,
      notCountedReason: 'not_contested',
    });
    await insertMemberVote(db, {
      rollCall: { id: rollCall.id, measureVersionId: null },
      person: { id: m.member.id, sourceKey: m.member.key },
      option: 'yes',
    });
    await zzOn();
    const rows = (await page(m.member.id, `?bodyKey=${m.earlierBodyKey}&limit=50`)).items;
    const row = rowOf(rows, rollCall.sourceKey);
    expect(row.contest).toBe('unanimous');
    expect(row.localLine).toBeNull();
  });

  it('a local row carries its tag with no family, effect or count', async () => {
    await zzOn();
    const rows = (await page(m.councilMember.id)).items;
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.bodyKey).toBe(m.localBodyKey);
      expect(row.label).toMatchObject({
        method: 'tag_only',
        familyId: null,
        effect: null,
      });
      expect(row.counted).toBeNull();
      expect(row.notCountedReason).toBeNull();
    }
  });

  it('pages only votes inside the earlier membership, including both endpoints', async () => {
    await zzOn();
    await db.execute(
      sql`update record_body_members set first_day = '2021-03-11', last_day = '2021-03-12'
          where body_id = ${m.earlierBodyId} and person_id = ${m.member.id}`,
    );
    const query = `?bodyKey=${m.earlierBodyKey}&limit=1`;
    const first = await page(m.member.id, query);
    expect(first.items).toMatchObject([{ date: '2021-03-12', counted: true }]);
    expect(first.nextCursor).toBeTruthy();
    const last = await page(m.member.id, `${query}&cursor=${first.nextCursor ?? ''}`);
    expect(last.items).toMatchObject([{ date: '2021-03-11', counted: true }]);
    expect(last.nextCursor).toBeNull();
  });

  it("an earlier body's rows are listed under its name and filtered by its key", async () => {
    await zzOn();
    const rows = (await page(m.member.id, `?bodyKey=${m.earlierBodyKey}`)).items;
    expect(rows.map((row) => row.rollCallKey).sort()).toEqual(
      m.earlierMeasures.map((measure) => measure.rollCallKey).sort(),
    );
    for (const row of rows) {
      expect(row.bodyKey).toBe('zz-senate');
      expect(row.bodyName).toBe('Fixture State Senate');
      // The senate is shown directed: every row the earlier family counts is counted.
      expect(row.counted).toBe(true);
    }
    // Without a key the House's rows and the senate's come together, newest first.
    const all = (await page(m.member.id, '?limit=50')).items;
    expect(new Set(all.map((row) => row.bodyKey))).toEqual(new Set(['us-house', 'zz-senate']));
    expect(all[0]?.bodyKey).toBe('us-house');
  });

  it('a body key the person never sat in is 404', async () => {
    await zzOn();
    for (const bodyKey of ['legistar:fixture-city', 'zz-house', 'no-such-body']) {
      await expectEnvelope(
        await get(m.member.id, `?bodyKey=${encodeURIComponent(bodyKey)}`),
        'not_found',
      );
    }
    await expectEnvelope(
      await get(m.councilMember.id, `?bodyKey=${m.earlierBodyKey}`),
      'not_found',
    );
  });

  it('switch off is 404, no-store and no forbidden key for the new rows', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    await expectEnvelope(await get(m.councilMember.id), 'not_found');
    await zzOn();
    await page(m.councilMember.id);
    await page(m.member.id, `?bodyKey=${m.earlierBodyKey}`);
  });
});
