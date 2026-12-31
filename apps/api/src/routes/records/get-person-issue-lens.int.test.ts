import type { Db } from '@citizenrun/db';
import {
  insertIssueFamily,
  insertJurisdiction,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureSponsor,
  insertMeasureVersion,
  insertMemberVote,
  insertOffice,
  insertRateCounter,
  insertRecordBody,
  insertRecordBodyMember,
  insertRecordHold,
  insertRecordOverride,
  insertRollCall,
  setRecordScopeRule,
  setUserIssues,
} from '@citizenrun/db/testing';
import { ISSUE_IDS, PersonIssueLensSchema, PersonRecordSchema, newId } from '@citizenrun/shared';
import type { IssueLensLine, PersonIssueLens } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../../openapi.ts';
import {
  earlyInMinute,
  expectEnvelope,
  invalidFields,
  keysOf,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type { RecordFixture } from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';
import { getPersonIssueLensRoute } from './get-person-issue-lens.ts';

// E-REC-15: TEST-api-REC for GET /v1/people/:id/issues, on the shared record fixture (one House
// body, a member with counted votes on the fixture issue and a current quote) plus made-up rows
// named "Fixture": a sponsored-only measure, an executive order with its two-pass label and a
// 287(g) agreement tied to its issue by rule.

const MINUTE_MS = 60_000;
/** record.read: 600 a minute per signed-in user. */
const RECORD_READS_PER_MINUTE = 600;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
const CHECKED_AT = '2026-12-01T12:00:00.000Z';
const SOURCE = 'https://fixture.example.gov/actions/';
const POLICING = 'policing-justice';
const ORDER_KEY = 'exec:US:executive_order:93001';
const AGREEMENT_KEY = 'exec:NC:agreement_287g:fixture-county';

let testApp: TestApp;
let db: Db;
let f: RecordFixture;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
  f = await insertRecordFixture(db);
});

async function on(
  s: { directions?: readonly string[]; lists?: Record<string, 'on' | 'off'> } = {},
): Promise<void> {
  await turnRecordSwitches(db, testApp.deps.clock, { records: true, ...s });
  resetRecordContextCache();
}

function get(id: string, query = '', options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/people/${id}/issues${query}`, options);
}

async function lens(query = '', options: TestRequestOptions = {}): Promise<PersonIssueLens> {
  return PersonIssueLensSchema.parse(await okBody(await get(f.member.id, query, options)));
}

function lineOf(body: PersonIssueLens, issueId: string = f.issueId): IssueLensLine {
  const found = body.issues.find((item) => item.issueId === issueId);
  if (found === undefined) {
    throw new Error(`no line ${issueId}`);
  }
  return found;
}

/** The issues in their fixed order. */
async function issueSort(): Promise<Map<string, number>> {
  const rows = await db.execute<{ id: string; sort: number }>(
    sql`select id, sort from issues`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row.sort]));
}

async function sortedIssues(): Promise<string[]> {
  const sorts = await issueSort();
  return [...sorts.keys()].sort((a, b) => (sorts.get(a) ?? 0) - (sorts.get(b) ?? 0));
}

/** A measure of the fixture body with no roll call, the member its primary sponsor, labelled. */
async function sponsoredOnly(
  issueId: string = f.issueId,
  versionDate = '2025-06-01',
  bodyId: string = f.bodyId,
): Promise<{ id: string; key: string; version: { id: string; sourceKey: string } }> {
  const family =
    issueId === f.issueId
      ? await familyRef()
      : await insertIssueFamily(db, { issueId, issueTopicName: `Fixture topic ${issueId}` });
  const measure = await insertMeasure(db, { bodyId });
  const version = await insertMeasureVersion(db, {
    measure: { id: measure.id, sourceKey: measure.sourceKey },
    versionDate,
  });
  await insertMeasureLabel(db, {
    version: { id: version.id, sourceKey: version.sourceKey, measureId: measure.id },
    family: { id: family.id, sourceKey: family.sourceKey, issueId },
    status: 'tagged',
    quote: 'Fixture sponsored quote',
  });
  await insertMeasureSponsor(db, {
    measure: { id: measure.id, sourceKey: measure.sourceKey },
    person: { id: f.member.id, sourceKey: f.member.key },
  });
  return {
    id: measure.id,
    key: measure.sourceKey,
    version: { id: version.id, sourceKey: version.sourceKey },
  };
}

async function familyRef(): Promise<{ id: string; sourceKey: string }> {
  const [row] = await db.execute<{ id: string }>(
    sql`select id from issue_families where source_key = ${f.familyKey}`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('no fixture family');
  }
  return { id: row.id, sourceKey: f.familyKey };
}

async function insertAction(a: {
  key: string;
  kind: string;
  scope: string;
  officeId: string;
  date: string;
}): Promise<string> {
  const id = newId();
  await db.execute(
    sql`insert into executive_actions (
          id, source_key, kind, scope, office_id, person_id, holder_basis, holder_conflict,
          measure_key, measure_id, identifier, title, action_date, action_text, number,
          agreement_model, source_url, document_url, checked_at)
        values (
          ${id}::uuid, ${a.key}, ${a.kind}, ${a.scope}, ${a.officeId}::uuid,
          ${f.member.id}::uuid, 'term_dates', false, null, null, null,
          ${`Fixture act ${a.key}`}, ${a.date}::date, 'Fixture words', null,
          ${a.kind === 'agreement_287g' ? 'jail_enforcement' : null}, ${SOURCE}, null,
          ${CHECKED_AT}::timestamptz)`,
  );
  return id;
}

/**
 * The member's executive order on the fixture issue (two passes) and a 287(g) agreement (rule);
 * returns the chief executive's office.
 */
async function executiveActs(): Promise<string> {
  const nation = await insertJurisdiction(db, { state: 'US' });
  const nc = await insertJurisdiction(db, { state: 'NC' });
  const chief = await insertOffice(db, {
    jurisdictionId: nation.id,
    officeTypeId: 'us-president',
    title: 'Fixture Chief Executive',
  });
  const governor = await insertOffice(db, {
    jurisdictionId: nc.id,
    officeTypeId: 'governor',
    title: 'Fixture Governor',
  });
  const family = await familyRef();
  const orderId = await insertAction({
    key: ORDER_KEY,
    kind: 'executive_order',
    scope: 'US',
    officeId: chief.id,
    date: '2025-02-01',
  });
  await db.execute(
    sql`insert into executive_action_labels (
          id, source_key, executive_action_id, issue_id, family_id, quote, quote_source, method,
          rule_basis, rubric_version, model, checked_at)
        values (
          ${newId()}::uuid, ${`${ORDER_KEY}|${f.issueId}|${family.sourceKey}`}, ${orderId}::uuid,
          ${f.issueId}, ${family.id}::uuid, 'Fixture order quote', 'text', 'two_pass', null,
          '2026.1', 'fixture-model', ${CHECKED_AT}::timestamptz)`,
  );
  const agreementId = await insertAction({
    key: AGREEMENT_KEY,
    kind: 'agreement_287g',
    scope: 'NC',
    officeId: governor.id,
    date: '2024-07-01',
  });
  await db.execute(
    sql`insert into executive_action_labels (
          id, source_key, executive_action_id, issue_id, family_id, quote, quote_source, method,
          rule_basis, rubric_version, model, checked_at)
        values (
          ${newId()}::uuid, ${`${AGREEMENT_KEY}|${POLICING}|`}, ${agreementId}::uuid,
          ${POLICING}, null, null, null, 'rule', 'fixture-287g', null, null,
          ${CHECKED_AT}::timestamptz)`,
  );
  return chief.id;
}

async function signedIn(
  picks: ReadonlyArray<{ issueId: string; starred?: boolean }>,
): Promise<TestAuth> {
  const { userId, auth } = await viewerAuth(testApp);
  await setUserIssues(db, userId, picks);
  return auth;
}

describe('GET /v1/people/:id/issues', () => {
  it('ok: logged out gives every issue in issues.sort, the fixture issue with its record', async () => {
    await on({ directions: ['US'] });
    const body = await lens();
    expect(body.personId).toBe(f.member.id);
    expect(body.issues.map((item) => item.issueId)).toEqual(await sortedIssues());
    expect(body.issues).toHaveLength(ISSUE_IDS.length);
    const line = lineOf(body);
    expect(line.votes.listed).toBeGreaterThan(0);
    expect(line.votes.votesHref).toBe(`/c/${f.member.slug}/record/${f.issueId}`);
    expect(line.statement?.issueId).toBe(f.issueId);
    // An issue with no row: nothing listed, nothing counted, no link.
    const empty = lineOf(body, POLICING);
    expect(empty.votes).toEqual({
      listed: 0,
      larger: 0,
      counted: 0,
      familyLines: [],
      votesHref: null,
    });
    expect(empty.sponsored).toEqual({ count: 0, latest: [] });
    expect(empty.executive).toEqual({ count: 0, latest: [] });
    expect(empty.statement).toBeNull();
  });

  it('votes, family lines, the statement and the money line are those of the Record section', async () => {
    await on({ directions: ['US'] });
    const record = PersonRecordSchema.parse(
      await okBody(await testApp.request.get(`/v1/people/${f.member.id}/record`)),
    );
    const topic = record.topics.find((item) => item.issueId === f.issueId);
    const line = lineOf(await lens());
    expect(line.topicName).toBe(topic?.topicName);
    expect(line.votes.listed).toBe(topic?.listedCount);
    expect(line.votes.larger).toBe(topic?.largerCount);
    expect(line.votes.familyLines).toEqual(topic?.families);
    expect(line.votes.counted).toBe(
      (topic?.families ?? [])
        .filter((claim) => claim.kind === 'votes')
        .reduce((sum, claim) => sum + claim.mCounted, 0),
    );
    expect(line.votes.counted).toBeGreaterThan(0);
    expect(line.statement).toEqual(topic?.ownWords);
    expect(line.moneyLine).toEqual(topic?.moneyLine);
  });

  it('signed in with two picks gives those two, starred first', async () => {
    await on();
    const auth = await signedIn([
      { issueId: f.issueId, starred: false },
      { issueId: POLICING, starred: true },
    ]);
    const body = await lens('', { auth });
    expect(body.issues.map((item) => item.issueId)).toEqual([POLICING, f.issueId]);
    // The picks choose and order the issues and are never echoed.
    const keys = keysOf(body);
    expect(keys.has('starred')).toBe(false);
    expect(keys.has('picks')).toBe(false);
  });

  it('issueIds overrides the picks', async () => {
    await on();
    const auth = await signedIn([{ issueId: f.issueId }, { issueId: POLICING, starred: true }]);
    const body = await lens(`?issueIds=${ISSUE_IDS[3]},${ISSUE_IDS[2]},${ISSUE_IDS[3]}`, { auth });
    const sorts = await issueSort();
    expect(body.issues.map((item) => item.issueId)).toEqual(
      [ISSUE_IDS[2], ISSUE_IDS[3]].sort((a, b) => (sorts.get(a) ?? 0) - (sorts.get(b) ?? 0)),
    );
    const loggedOut = await lens(`?issueIds=${POLICING}`);
    expect(loggedOut.issues.map((item) => item.issueId)).toEqual([POLICING]);
  });

  it('an unknown issue id is 400', async () => {
    await on();
    expect(await invalidFields(await get(f.member.id, '?issueIds=unicorns'))).toContain('issueIds');
    expect(
      await invalidFields(await get(f.member.id, `?issueIds=${f.issueId},not-an-issue`)),
    ).toContain('issueIds');
  });

  it('the order never follows a count', async () => {
    await on({ directions: ['US'] });
    // The issue last in sort gets three sponsored measures; an earlier one has nothing.
    const order = await sortedIssues();
    const last = order.at(-1) ?? '';
    const early = order.find((issueId) => issueId !== f.issueId && issueId !== last) ?? '';
    for (const date of ['2025-01-01', '2025-02-01', '2025-03-01']) {
      await sponsoredOnly(last, date);
    }
    const body = await lens(`?issueIds=${last},${early},${f.issueId}`);
    expect(lineOf(body, last).sponsored.count).toBe(3);
    expect(body.issues.map((item) => item.issueId)).toEqual(
      order.filter((issueId) => [last, early, f.issueId].includes(issueId)),
    );
  });

  it('a sponsored-only measure on a listed body appears tagged and adds nothing to counted', async () => {
    await on({ directions: ['US'] });
    const before = lineOf(await lens()).votes;
    const measure = await sponsoredOnly();
    const directed = lineOf(await lens());
    expect(directed.votes).toEqual(before);
    expect(directed.sponsored.count).toBe(1);

    // The body shown listed (directions off): the measure is still listed, nothing is counted.
    await setRecordScopeRule(db, 'US', { directions: 'off' });
    await on();
    const listed = lineOf(await lens());
    expect(listed.votes.counted).toBeNull();
    expect(listed.votes.familyLines).toEqual([]);
    expect(listed.sponsored).toEqual({
      count: 1,
      latest: [
        {
          measureKey: measure.key,
          slug: expect.any(String) as string,
          identifier: expect.any(String) as string,
          title: expect.any(String) as string,
          introducedOn: '2025-06-01',
          quote: 'Fixture sponsored quote',
          method: 'two_pass',
          status: 'tagged',
        },
      ],
    });
  });

  it("a measure sponsored in an earlier office is left out, and that office's votes stay", async () => {
    const senate = await insertRecordBody(db, {
      stage: 'listed',
      listedOn: '2026-06-01',
      asOf: '2026-11-01',
    });
    const person = { id: f.member.id, sourceKey: f.member.key };
    await insertRecordBodyMember(db, {
      body: { id: senate.id, sourceKey: senate.sourceKey },
      person,
      firstDay: '2019-01-14',
      lastDay: '2022-12-31',
      isCurrent: false,
    });
    await db.execute(
      sql`insert into record_scope_rules (scope, lists, directions)
          values (${senate.scope}, 'on', 'off')
          on conflict (scope) do update set lists = 'on', directions = 'off'`,
    );
    await on();
    const listed = lineOf(await lens()).votes.listed;
    const current = await sponsoredOnly();
    const earlier = await sponsoredOnly(f.issueId, '2021-06-01', senate.id);
    const rollCall = await insertRollCall(db, {
      body: { id: senate.id, sourceKey: senate.sourceKey },
      measure: { id: earlier.id, sourceKey: earlier.key },
      version: earlier.version,
      voteDate: '2021-07-01',
    });
    await insertMemberVote(db, {
      rollCall: { id: rollCall.id, measureVersionId: null },
      person,
      option: 'yes',
    });
    const both = lineOf(await lens());
    expect(both.votes.listed).toBe(listed + 1);
    expect(both.sponsored.count).toBe(1);
    expect(both.sponsored.latest.map((row) => row.measureKey)).toEqual([current.key]);
    // With no present office the earlier one still gives its vote, and no measure.
    await db.execute(
      sql`update officeholders set until = '2026-01-03' where person_id = ${f.member.id}::uuid`,
    );
    const left = lineOf(await lens());
    expect(left.votes.listed).toBe(1);
    expect(left.sponsored).toEqual({ count: 0, latest: [] });
  });

  it('a held measure is left out of sponsored', async () => {
    await on();
    const measure = await sponsoredOnly();
    expect(lineOf(await lens()).sponsored.count).toBe(1);
    await insertRecordHold(db, {
      targetType: 'measure_label',
      targetKey: measure.key,
      targetId: measure.id,
      measureId: measure.id,
    });
    expect(lineOf(await lens()).sponsored).toEqual({ count: 0, latest: [] });
  });

  it('an executive order with a two-pass label appears with its quote', async () => {
    await on();
    await executiveActs();
    const line = lineOf(await lens());
    expect(line.executive.count).toBe(1);
    expect(line.executive.latest).toEqual([
      {
        action: expect.objectContaining({
          key: ORDER_KEY,
          kind: 'executive_order',
          office: expect.objectContaining({ title: 'Fixture Chief Executive' }) as unknown,
          person: { id: f.member.id, name: 'Fixture Member A' },
        }) as unknown,
        via: 'document_label',
        quote: 'Fixture order quote',
      },
    ]);
  });

  it("a 287(g) agreement appears under policing-justice with via 'rule' and no quote", async () => {
    await on();
    await executiveActs();
    const line = lineOf(await lens(), POLICING);
    expect(line.executive.count).toBe(1);
    expect(line.executive.latest.map((item) => [item.action.key, item.via, item.quote])).toEqual([
      [AGREEMENT_KEY, 'rule', null],
    ]);
    expect(line.executive.latest[0]?.action.agreementModel).toBe('jail_enforcement');
    // The agreement's scope shown off leaves it out, the record itself still shown.
    await on({ lists: { NC: 'off' } });
    expect(lineOf(await lens(), POLICING).executive).toEqual({ count: 0, latest: [] });
  });

  it('a held act is sent under review and a withdrawn one is left out, as E-REC-12 sends them', async () => {
    await on();
    await executiveActs();
    const idOf = async (key: string): Promise<string> => {
      const [row] = await db.execute<{ id: string }>(
        sql`select id from executive_actions where source_key = ${key}`,
        'objects',
      );
      if (row === undefined) throw new Error('no fixture act');
      return row.id;
    };
    const plain = lineOf(await lens()).executive.latest[0]?.action;
    expect(plain).toMatchObject({
      underReview: false,
      reportTarget: { targetType: 'executive_action', targetKey: ORDER_KEY },
    });
    await insertRecordHold(db, {
      targetType: 'executive_action',
      targetKey: ORDER_KEY,
      targetId: await idOf(ORDER_KEY),
    });
    await insertRecordOverride(db, {
      targetType: 'executive_action',
      targetKey: AGREEMENT_KEY,
      targetId: await idOf(AGREEMENT_KEY),
      action: 'withdraw',
      value: { target_type: 'executive_action', action: 'withdraw' },
    });
    const body = await lens();
    expect(lineOf(body).executive.latest.map((item) => item.action)).toEqual([
      expect.objectContaining({
        key: ORDER_KEY,
        underReview: true,
        line: { template: 'record.under_review', values: {} },
      }) as unknown,
    ]);
    expect(lineOf(body, POLICING).executive.latest).toEqual([]);
  });

  it('a withdrawn act is not counted, and the next newest takes its place in the three', async () => {
    await on();
    const chiefId = await executiveActs();
    // Three more orders tied to the fixture issue by rule, each newer than the first.
    const second = 'exec:US:executive_order:93002';
    const third = 'exec:US:executive_order:93003';
    const newest = 'exec:US:executive_order:93004';
    for (const [index, key] of [second, third, newest].entries()) {
      const id = await insertAction({
        key,
        kind: 'executive_order',
        scope: 'US',
        officeId: chiefId,
        date: `2025-0${String(index + 3)}-01`,
      });
      await db.execute(
        sql`insert into executive_action_labels (
              id, source_key, executive_action_id, issue_id, family_id, quote, quote_source, method,
              rule_basis, rubric_version, model, checked_at)
            values (
              ${newId()}::uuid, ${`${key}|${f.issueId}|`}, ${id}::uuid, ${f.issueId}, null, null,
              null, 'rule', 'fixture-rule', null, null, ${CHECKED_AT}::timestamptz)`,
      );
    }
    const before = lineOf(await lens()).executive;
    expect(before.count).toBe(4);
    expect(before.latest.map((item) => item.action.key)).toEqual([newest, third, second]);
    const [row] = await db.execute<{ id: string }>(
      sql`select id from executive_actions where source_key = ${newest}`,
      'objects',
    );
    if (row === undefined) throw new Error('no fixture act');
    await insertRecordOverride(db, {
      targetType: 'executive_action',
      targetKey: newest,
      targetId: row.id,
      action: 'withdraw',
      value: { target_type: 'executive_action', action: 'withdraw' },
    });
    // Counted and ranked after the withdrawal: three acts, the oldest back among the newest three.
    const after = lineOf(await lens()).executive;
    expect(after.count).toBe(3);
    expect(after.latest.map((item) => item.action.key)).toEqual([third, second, ORDER_KEY]);
  });

  it('the response holds no direction for an executive document', async () => {
    await on({ directions: ['US'] });
    await executiveActs();
    const body = await lens();
    const executive = JSON.stringify(body.issues.map((item) => item.executive));
    for (const word of ['yesMeans', 'yes_means', 'advances', 'reverses', 'direction', 'effect']) {
      expect(executive).not.toContain(word);
    }
    for (const item of body.issues.flatMap((line) => line.executive.latest)) {
      expect(Object.keys(item).sort()).toEqual(['action', 'quote', 'via']);
    }
  });

  it("the office's relevance comes from office_issues of the person's current seats", async () => {
    await on();
    await db.execute(
      sql`insert into office_issues (office_id, issue_id, relevance)
          values (${f.officeId}::uuid, ${f.issueId}, 3), (${f.officeId}::uuid, ${POLICING}, 1)
          on conflict (office_id, issue_id) do update set relevance = excluded.relevance`,
    );
    const body = await lens(`?issueIds=${f.issueId},${POLICING}`);
    expect(lineOf(body).officeRelevance).toEqual([{ officeId: f.officeId, relevance: 3 }]);
    expect(lineOf(body, POLICING).officeRelevance).toEqual([
      { officeId: f.officeId, relevance: 1 },
    ]);
  });

  it('topic_lines_on off gives not_live lines', async () => {
    await on();
    const body = await lens();
    expect(new Set(body.issues.map((item) => item.moneyLine.status))).toEqual(
      new Set(['not_live']),
    );
  });

  it('a scope with lists off gives 404', async () => {
    await on({ lists: { US: 'off' } });
    await expectEnvelope(await get(f.member.id), 'not_found');
  });

  it("the route's schema and rate limit", () => {
    expect(getPersonIssueLensRoute.operationId).toBe('getPersonIssueLens');
    expect(getPersonIssueLensRoute.path).toBe('/people/{id}/issues');
    expect(getPersonIssueLensRoute['x-route']).toEqual({
      auth: 'optional',
      rateLimit: 'record.read',
      public: true,
    });
    const operation = (
      buildOpenApiDocument()['paths'] as Record<string, Record<string, Record<string, unknown>>>
    )['/v1/people/{id}/issues']?.['get'];
    expect(operation?.['operationId']).toBe('getPersonIssueLens');
    expect(JSON.stringify(operation?.['responses'])).toContain(
      '#/components/schemas/PersonIssueLens',
    );
  });

  it('rejects invalid input; envelope on every error', async () => {
    await on();
    expect(await invalidFields(await get('not-a-uuid'))).toContain('id');
    await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
  });

  it('records_on off answers as an unknown id', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    const off = await expectEnvelope(await get(f.member.id), 'not_found');
    const unknown = await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
    expect(off).toEqual(unknown);
  });

  it('allows logged-out reads, with no-store', async () => {
    await on();
    const response = await get(f.member.id);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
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
});
