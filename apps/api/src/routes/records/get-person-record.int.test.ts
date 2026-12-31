import type { Db } from '@citizenrun/db';
import {
  insertCandidacy,
  insertElection,
  insertIssueFamily,
  insertJurisdiction,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureVersion,
  insertMemberVote,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPersonQuote,
  insertPersonReply,
  insertPositionClaim,
  insertRateCounter,
  insertRecordBody,
  insertRecordHold,
  insertRollCall,
  insertUser,
  setRecordScopeRule,
  setUserIssues,
} from '@citizenrun/db/testing';
import {
  ISSUE_IDS,
  PersonDetailSchema,
  PersonIssueLensSchema,
  PersonRecordSchema,
  PersonServiceSchema,
  RecordVoteRowPageSchema,
} from '@citizenrun/shared';
import type { PersonRecord, RenderedLine } from '@citizenrun/shared';
import { personClaimsKey } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  invalidFields,
  keysOf,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache, resolveRecordContext } from '../../services/records/context.ts';
import { buildPersonRecord } from '../../services/records/person-record.ts';
import {
  insertFormerSenator,
  insertM16RecordFixture,
  insertRecordFixture,
  runFor,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type {
  M16RecordFixture,
  RecordFixture,
} from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-REC-01: TEST-api-REC for GET /v1/people/:id/record.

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

/** Turns the record switch on, with `directions` on for the named scopes. */
async function on(
  s: { directions?: readonly string[]; lists?: Record<string, 'on' | 'off'> } = {},
): Promise<void> {
  await turnRecordSwitches(db, testApp.deps.clock, { records: true, ...s });
  resetRecordContextCache();
}

function get(id: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/people/${id}/record`, options);
}

async function record(id: string, options: TestRequestOptions = {}): Promise<PersonRecord> {
  return PersonRecordSchema.parse(await okBody(await get(id, options)));
}

function templates(lines: readonly RenderedLine[] | null | undefined): string[] {
  return (lines ?? []).map((shown) => shown.template);
}

function topicOf(body: PersonRecord, issueId: string = f.issueId) {
  const topic = body.topics.find((item) => item.issueId === issueId);
  if (topic === undefined) {
    throw new Error(`no topic ${issueId}`);
  }
  return topic;
}

function memberRef() {
  return { id: f.member.id, sourceKey: f.member.key };
}

/** A family on the issue, so it has a neutral topic name, and a current quote of the member on it. */
async function quoteTopic(issueId: string): Promise<void> {
  await insertIssueFamily(db, { issueId, issueTopicName: `Fixture topic ${issueId}` });
  await insertPersonQuote(db, { person: memberRef(), issueId, pageDate: '2026-02-01' });
}

/** A labelled, audited measure of the fixture body on the issue, with the member's yes on it. */
async function votedTopic(issueId: string): Promise<void> {
  const family = await insertIssueFamily(db, {
    issueId,
    issueTopicName: `Fixture topic ${issueId}`,
  });
  const measure = await insertMeasure(db, { bodyId: f.bodyId });
  const version = await insertMeasureVersion(db, {
    measure: { id: measure.id, sourceKey: measure.sourceKey },
  });
  await insertMeasureLabel(db, {
    version: { id: version.id, sourceKey: version.sourceKey, measureId: measure.id },
    family: { id: family.id, sourceKey: family.sourceKey, issueId },
    status: 'audited',
    auditedOn: '2026-06-01',
  });
  const rollCall = await insertRollCall(db, {
    body: { id: f.bodyId, sourceKey: f.bodyKey },
    measure: { id: measure.id, sourceKey: measure.sourceKey },
    version: { id: version.id, sourceKey: version.sourceKey },
    voteDate: '2025-05-01',
  });
  await insertMemberVote(db, {
    rollCall: { id: rollCall.id, measureVersionId: version.id },
    person: memberRef(),
    option: 'yes',
  });
}

/** The issues in their fixed order. */
async function issueSort(): Promise<Map<string, number>> {
  const rows = await db.execute<{ id: string; sort: number }>(
    sql`select id, sort from issues`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row.sort]));
}

/** A legislator of a state body at `listed`, seated in that state. */
async function stateLegislator(state: string, jurisdictionId: string) {
  await insertRecordBody(db, {
    tier: 'state',
    scope: state,
    state,
    officeTypeIds: ['state-house'],
    sourceKey: `${state.toLowerCase()}-house`,
    stage: 'listed',
    listedOn: '2026-06-01',
    asOf: '2026-11-01',
  });
  const office = await insertOffice(db, { jurisdictionId, officeTypeId: 'state-house' });
  const person = await insertPerson(db);
  await insertOfficeholder(db, { personId: person.id, officeId: office.id });
  return person;
}

/** The member's claim, held through its measure (a sourced `measure_label` report). */
async function holdMeasure(index: number): Promise<void> {
  const measure = f.measures[index];
  if (measure === undefined) {
    throw new Error('no such measure');
  }
  await insertRecordHold(db, {
    targetType: 'measure_label',
    targetKey: measure.key,
    targetId: measure.id,
    measureId: measure.id,
  });
}

/** Candidate tools for the fixture's state, and the member claimed by a new user. */
async function claimedMember(candidateTools: boolean): Promise<string> {
  await db.execute(
    sql`insert into state_rules (state, candidate_tools) values ('ZZ', ${candidateTools})
        on conflict (state) do update set candidate_tools = ${candidateTools}`,
  );
  testApp.deps.clock.advance(30 * SECOND_MS);
  const owner = await insertUser(db);
  await db.execute(
    sql`update people set claimed_by = ${owner.id}::uuid where id = ${f.member.id}::uuid`,
  );
  return owner.id;
}

describe('GET /v1/people/:id/record', () => {
  beforeEach(async () => {
    f = await insertRecordFixture(db);
  });

  it('ok', async () => {
    await on({ directions: ['US'] });
    const body = await record(f.member.id);
    expect(body.personId).toBe(f.member.id);
    expect(body.coverage).toBe('covered');
    expect(body.coverageLine).toBeNull();
    expect(body.minutesUrl).toBeNull();
    expect(body.itemUrl).toBe(`/c/${f.member.slug}/record`);
    expect(body.bodies.map((item) => [item.bodyKey, item.stage, item.relation])).toEqual([
      ['us-house', 'directed', 'current'],
    ]);
    const topic = topicOf(body);
    expect(topic.votesHref).toBe(`/c/${f.member.slug}/record/${f.issueId}`);
    // Six passage rows, the procedural row and the larger bill; the title-only label is not listed.
    expect(topic.listedCount).toBe(8);
    expect(topic.largerCount).toBe(1);
    expect(templates(topic.lines)).toEqual(['record.larger_bills']);
    expect(topic.ownWords?.reportTarget).toEqual({
      targetType: 'person_quote',
      targetKey: f.quoteKey,
    });
  });

  it('rejects invalid input', async () => {
    await on();
    expect(await invalidFields(await get('not-a-uuid'))).toContain('id');
  });

  it('envelope on every error', async () => {
    await on();
    await expectEnvelope(await get('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
  });

  it('allows logged-out reads', async () => {
    await on();
    const response = await get(f.member.id);
    expect(response.status).toBe(200);
  });

  it('hides what the viewer may not see', async () => {
    await on({ directions: ['US'] });
    const { userId, auth } = await viewerAuth(testApp);
    await setUserIssues(db, userId, [{ issueId: f.issueId, starred: true }]);
    const body = await record(f.member.id, { auth });
    // The viewer's picks order the topics and are never echoed (INV-02).
    const keys = keysOf(body);
    expect(keys.has('starred')).toBe(false);
    expect(keys.has('picks')).toBe(false);
    expect(JSON.stringify(body)).not.toContain(userId);
    // Another member's claim is not on this member's record.
    expect(JSON.stringify(body)).not.toContain(f.claimKeys.other);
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
    const response = await get(f.member.id, { auth });
    await expectEnvelope(response, 'rate_limited');
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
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
    // okBody checks no-store and the forbidden keys.
    await okBody(await get(f.member.id));
  });

  it('no forbidden key', async () => {
    await on({ directions: ['US'] });
    await record(f.member.id);
    await record(f.other.id);
    await record(f.candidate.id);
  });

  it('logged out, topics come in the fixed issue order', async () => {
    await on();
    const later = ISSUE_IDS[5];
    const earlier = ISSUE_IDS[2];
    await quoteTopic(later);
    await quoteTopic(earlier);
    const sort = await issueSort();
    const body = await record(f.member.id);
    const ids = body.topics.map((topic) => topic.issueId);
    expect(ids).toEqual(
      [f.issueId, later, earlier].sort((a, b) => (sort.get(a) ?? 0) - (sort.get(b) ?? 0)),
    );
  });

  it('signed in with two picks, the starred pick comes first whatever its counts', async () => {
    await on({ directions: ['US'] });
    const picked = ISSUE_IDS[3];
    const starred = ISSUE_IDS[6];
    const other = ISSUE_IDS[1];
    await quoteTopic(picked);
    await quoteTopic(starred);
    await quoteTopic(other);
    const { userId, auth } = await viewerAuth(testApp);
    await setUserIssues(db, userId, [
      { issueId: picked, starred: false },
      { issueId: starred, starred: true },
    ]);
    const body = await record(f.member.id, { auth });
    const sort = await issueSort();
    const rest = [f.issueId, other].sort((a, b) => (sort.get(a) ?? 0) - (sort.get(b) ?? 0));
    expect(body.topics.map((topic) => topic.issueId)).toEqual([starred, picked, ...rest]);
  });

  it('a listed body shows no family, effect, summary or composition, and the footers', async () => {
    await on();
    const body = await record(f.member.id);
    const [shownBody] = body.bodies;
    expect(shownBody?.stage).toBe('listed');
    expect(shownBody?.summary).toBeNull();
    expect(shownBody?.composition).toBeNull();
    expect(templates(shownBody?.lines)).toEqual(['record.as_of']);
    const topic = topicOf(body);
    expect(topic.families).toEqual([]);
    expect(topic.lines).toEqual([]);
    expect(templates(body.footers)).toEqual([
      'record.footer_recorded_only',
      'record.footer_one_part',
    ]);
  });

  it("a directed body with directions on shows the fixture's family lines", async () => {
    await on({ directions: ['US'] });
    const body = await record(f.member.id);
    const [family] = topicOf(body).families;
    expect(family?.claimKey).toBe(f.claimKeys.member);
    expect(family?.familyId).toBe(f.familyKey);
    expect(family?.advances).toEqual({ for: 6, of: 6 });
    expect(family?.mCounted).toBe(6);
    expect(family?.category).toBe('mostly_for');
    expect(templates(family?.lines)).toEqual([
      'record.all_for',
      'record.body_line',
      'record.side_line',
      'record.category_for',
    ]);
    expect(family?.lines[0]?.values).toMatchObject({ count: 6 });
    expect(family?.sideRule?.template).toBe('record.side_rule');
    const [shownBody] = body.bodies;
    expect(templates(shownBody?.summary)).toEqual(['record.summary_lead', 'record.summary_topic']);
    expect(templates(shownBody?.composition)).toEqual([
      'record.composition',
      'record.composition_procedural',
    ]);
    expect(shownBody?.composition?.[0]?.values).toMatchObject({ count: 7, a: 3, b: 2, c: 1 });
  });

  it('the same body with directions off is listed', async () => {
    await on();
    const body = await record(f.member.id);
    expect(body.bodies[0]?.stage).toBe('listed');
    expect(topicOf(body).families).toEqual([]);
  });

  it('a directed body whose audit has not passed is listed', async () => {
    await on({ directions: ['US'] });
    const ctx = {
      ...(await resolveRecordContext(testApp.deps, testApp.deps.clock.now())),
      log: testApp.deps.logger,
    };
    const rollback = new Error('rollback');
    // A stored `directed` body always has a passed audit (record_bodies_directed_check); the
    // check is lifted inside a transaction that is rolled back, to prove the read's own rule.
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(
          sql`alter table record_bodies drop constraint record_bodies_directed_check`,
        );
        await tx.execute(
          sql`update record_bodies set audit_status = 'failed' where id = ${f.bodyId}::uuid`,
        );
        const body = await buildPersonRecord(tx, testApp.deps, ctx, {
          id: f.member.id,
          viewerId: null,
          now: testApp.deps.clock.now(),
        });
        if (body === 'not_found') {
          throw new Error('not found');
        }
        expect(body.bodies[0]?.stage).toBe('listed');
        expect(topicOf(body).families).toEqual([]);
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  });

  it("a held measure leaves every family's counts at once and the category can fall away", async () => {
    await on({ directions: ['US'] });
    await holdMeasure(0);
    const once = topicOf(await record(f.member.id)).families[0];
    expect(once?.mCounted).toBe(5);
    expect(once?.advances).toEqual({ for: 5, of: 5 });
    expect(once?.category).toBe('mostly_for');
    expect(once?.heldCount).toBe(1);
    const otherOnce = topicOf(await record(f.other.id)).families[0];
    expect(otherOnce?.heldCount).toBe(1);
    await holdMeasure(1);
    const twice = topicOf(await record(f.member.id)).families[0];
    expect(twice?.mCounted).toBe(4);
    expect(twice?.category).toBeNull();
    expect(templates(twice?.lines)).toContain('record.too_few');
  });

  it('a person-wide claim hold shows every family under review', async () => {
    await on({ directions: ['US'] });
    await insertRecordHold(db, {
      targetType: 'claim',
      targetKey: personClaimsKey(f.member.key),
      targetId: f.member.id,
      personId: f.member.id,
      placedBy: 'split',
    });
    const [family] = topicOf(await record(f.member.id)).families;
    expect(templates(family?.lines)).toEqual(['record.under_review']);
    expect(family?.sideRule).toBeNull();
    expect(family?.mCounted).toBe(0);
    expect(family?.category).toBeNull();
  });

  it('records off is 404', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    await expectEnvelope(await get(f.member.id), 'not_found');
    await on();
    await record(f.member.id);
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    await expectEnvelope(await get(f.member.id), 'not_found');
  });

  it('a scope whose lists is off is 404 for its legislator and 200 for a federal candidate living in that state', async () => {
    const wa = await insertJurisdiction(db, { state: 'WA' });
    const legislator = await stateLegislator('WA', wa.id);
    const office = await insertOffice(db, { jurisdictionId: wa.id, officeTypeId: 'us-house' });
    const election = await insertElection(db, { officeId: office.id });
    const candidate = await insertPerson(db);
    await insertCandidacy(db, { personId: candidate.id, electionId: election.id });
    await on();
    expect((await record(legislator.id)).bodies.map((item) => item.bodyKey)).toEqual(['wa-house']);
    await on({ lists: { WA: 'off' } });
    await expectEnvelope(await get(legislator.id), 'not_found');
    const body = await record(candidate.id);
    expect(body.coverage).toBe('no_covered_office');
    expect(templates([body.coverageLine].flatMap((item) => (item === null ? [] : [item])))).toEqual(
      ['record.no_covered_office'],
    );
  });

  it("Louisiana's lists rule is on", async () => {
    const la = await insertJurisdiction(db, { state: 'LA' });
    const legislator = await stateLegislator('LA', la.id);
    await on();
    const ctx = await resolveRecordContext(testApp.deps, testApp.deps.clock.now());
    expect(ctx.scopeRules.get('LA')?.lists).toBe('on');
    expect((await record(legislator.id)).bodies[0]?.scope).toBe('LA');
  });

  it('a topic with only a reply is listed with that reply', async () => {
    const issueId = ISSUE_IDS[4];
    const owner = await claimedMember(true);
    await insertIssueFamily(db, { issueId, issueTopicName: 'Fixture reply topic' });
    const reply = await insertPersonReply(db, { person: memberRef(), issueId, authorId: owner });
    await on();
    const topic = topicOf(await record(f.member.id), issueId);
    expect(topic.reply).toEqual({
      issueId,
      text: reply.body,
      updatedAt: reply.updatedAt.toISOString(),
    });
    expect(topic.listedCount).toBe(0);
    expect(topic.families).toEqual([]);
    expect(topic.topicName).toBe('Fixture reply topic');
  });

  it('a reply by someone who is not the claimed owner is not shown', async () => {
    await claimedMember(true);
    const stranger = await insertUser(db);
    await insertPersonReply(db, { person: memberRef(), issueId: f.issueId, authorId: stranger.id });
    await on();
    expect(topicOf(await record(f.member.id)).reply).toBeNull();
  });

  it("the reply is hidden when the state's candidate tools are off", async () => {
    const owner = await claimedMember(false);
    await insertPersonReply(db, { person: memberRef(), issueId: f.issueId, authorId: owner });
    await on();
    expect(topicOf(await record(f.member.id)).reply).toBeNull();
  });

  it('every reportable item carries its report target', async () => {
    await on({ directions: ['US'] });
    const topic = topicOf(await record(f.member.id));
    expect(topic.families.map((family) => family.reportTarget)).toEqual([
      { targetType: 'claim', targetKey: f.claimKeys.member },
    ]);
    expect(topic.ownWords?.reportTarget).toEqual({
      targetType: 'person_quote',
      targetKey: f.quoteKey,
    });
    expect(topic.ownWords?.itemUrl).toBe(
      `/c/${f.member.slug}/record/${f.issueId}?quote=${encodeURIComponent(f.quoteKey)}`,
    );
    // The topic line's target is sent only with a `names` or `none` line.
    expect(topic.reportTarget).toBeNull();
  });

  it('topic lines off makes every money line not_live', async () => {
    await on({ directions: ['US'] });
    const body = await record(f.member.id);
    expect(body.topics.length).toBeGreaterThan(0);
    for (const topic of body.topics) {
      expect(topic.moneyLine).toEqual({
        status: 'not_live',
        committees: [],
        window: null,
        through: null,
        checked: null,
        unchecked: null,
        uncheckedCommittees: [],
      });
    }
  });

  it('a member failing the completeness check is incomplete with no family lines', async () => {
    await on({ directions: ['US'] });
    await db.execute(
      sql`update record_body_members set complete = false, roll_calls_linked = 5, votes_cast = 5
          where person_id = ${f.member.id}::uuid`,
    );
    const body = await record(f.member.id);
    expect(body.coverage).toBe('incomplete');
    expect(body.coverageLine?.template).toBe('record.member_incomplete');
    expect(body.bodies[0]?.memberCoverage).toBe('incomplete');
    expect(templates(body.bodies[0]?.lines)).toEqual(['record.as_of', 'record.member_incomplete']);
    expect(body.bodies[0]?.summary).toBeNull();
    expect(topicOf(body).families).toEqual([]);
  });

  it('a title-only label never adds a topic', async () => {
    const issueId = ISSUE_IDS[7];
    const family = await insertIssueFamily(db, { issueId });
    const measure = await insertMeasure(db, { bodyId: f.bodyId });
    const version = await insertMeasureVersion(db, {
      measure: { id: measure.id, sourceKey: measure.sourceKey },
      textBasis: 'title',
      textSha256: null,
      textChars: null,
    });
    await insertMeasureLabel(db, {
      version: { id: version.id, sourceKey: version.sourceKey, measureId: measure.id },
      family: { id: family.id, sourceKey: family.sourceKey, issueId },
      sourceKey: `${version.sourceKey}|${issueId}|`,
      familyId: null,
      yesMeans: null,
      clean: null,
      binding: null,
      quoteSource: 'title',
      method: 'title_only',
      model: null,
    });
    const rollCall = await insertRollCall(db, {
      body: { id: f.bodyId, sourceKey: f.bodyKey },
      measure: { id: measure.id, sourceKey: measure.sourceKey },
      version: { id: version.id, sourceKey: version.sourceKey },
    });
    await insertMemberVote(db, {
      rollCall: { id: rollCall.id, measureVersionId: version.id },
      person: memberRef(),
    });
    await on();
    const body = await record(f.member.id);
    expect(body.topics.map((topic) => topic.issueId)).not.toContain(issueId);
  });

  it('the summary always carries the recorded votes cast', async () => {
    await on({ directions: ['US'] });
    const lead = (await record(f.member.id)).bodies[0]?.summary?.[0];
    expect(lead).toEqual({
      template: 'record.summary_lead',
      values: { count: 6, recorded: 10, sinceYear: 2023, body: expect.any(String) as string },
    });
    await db.execute(
      sql`update record_body_members
          set roll_calls_in_service = 50, roll_calls_linked = 50, votes_cast = 42
          where person_id = ${f.member.id}::uuid`,
    );
    const again = (await record(f.member.id)).bodies[0]?.summary?.[0];
    expect(again?.values).toMatchObject({ recorded: 42 });
  });

  it('the composition line drops a held measure from its class', async () => {
    await on({ directions: ['US'] });
    const measure = f.measures[0];
    if (measure === undefined) {
      throw new Error('no measure');
    }
    await db.execute(
      sql`update roll_calls
          set party_tallies = ${JSON.stringify([
            { party: 'democratic', yes: 10, no: 30, other: 0 },
            { party: 'republican', yes: 40, no: 5, other: 0 },
          ])}::jsonb
          where source_key = ${measure.rollCallKey}`,
    );
    const before = (await record(f.member.id)).bodies[0]?.composition?.[0]?.values;
    expect(before).toMatchObject({ count: 7, a: 3, b: 2, c: 1 });
    await holdMeasure(0);
    const after = (await record(f.member.id)).bodies[0]?.composition?.[0]?.values;
    expect(after).toMatchObject({ count: 6, a: 2, b: 2, c: 1 });
  });

  it("a merged person's id answers the survivor's record", async () => {
    await on();
    const merged = await insertPerson(db, { mergedInto: f.member.id });
    const body = await record(merged.id);
    expect(body.personId).toBe(f.member.id);
  });

  it('a roster-only person is 404', async () => {
    await on();
    const rosterOnly = await insertPerson(db, { rosterOnly: true });
    await expectEnvelope(await get(rosterOnly.id), 'not_found');
  });

  it('no model prose in any field', async () => {
    await on({ directions: ['US'] });
    const body = await record(f.member.id);
    const keys = keysOf(body);
    for (const prose of ['summaryText', 'description', 'explanation', 'positionSummary']) {
      expect(keys.has(prose)).toBe(false);
    }
    // Every line is a template id with its values; no sentence leaves the server.
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(walk);
      } else if (typeof node === 'object' && node !== null) {
        const entries = Object.entries(node);
        if ('template' in node) {
          expect(Object.keys(node).sort()).toEqual(['template', 'values']);
        }
        entries.forEach(([, child]) => {
          walk(child);
        });
      }
    };
    walk(body);
  });

  it('twenty topics load in the same number of statements as one', async () => {
    await on({ directions: ['US'] });
    await record(f.member.id);
    await record(f.member.id);
    const one = testApp.statementCount();
    for (const issueId of ISSUE_IDS.slice(1)) {
      await votedTopic(issueId);
      await insertPersonQuote(db, { person: memberRef(), issueId, pageDate: '2026-03-01' });
    }
    const body = await record(f.member.id);
    expect(body.topics).toHaveLength(ISSUE_IDS.length);
    expect(testApp.statementCount()).toBe(one);
  });
});

describe('GET /v1/people/:id/record: earlier offices, local lists and the fixed states', () => {
  let m: M16RecordFixture;

  /** The fixture, with records on and both scopes' lists and directions on. */
  async function m16(opts: { earlierStage?: 'listed' | 'directed' } = {}): Promise<void> {
    m = await insertM16RecordFixture(db, opts);
    f = m;
    await on({ directions: ['US', 'ZZ'], lists: { US: 'on', ZZ: 'on' } });
  }

  function bodiesOf(body: PersonRecord): string[][] {
    return body.bodies.map((item) => [item.bodyKey, item.relation, item.stage]);
  }

  it('an earlier office shows under its own body, after the current one, never merged', async () => {
    await m16();
    const body = await record(m.member.id);
    expect(bodiesOf(body)).toEqual([
      ['us-house', 'current', 'directed'],
      ['zz-senate', 'prior_office', 'directed'],
    ]);
    const families = topicOf(body).families;
    expect(families.map((family) => [family.bodyKey, family.kind, family.claimKey])).toEqual([
      ['us-house', 'votes', m.claimKeys.member],
      ['zz-senate', 'prior_office_votes', m.earlierFamilyClaimKey],
    ]);
    const earlier = families[1];
    expect(earlier?.lines[0]).toEqual({
      template: 'record.prior_office',
      values: {
        office: 'State senator',
        fromYear: 2019,
        toYear: 2024,
        x: 5,
        count: 6,
        phrase: 'expand fixture housing',
      },
    });
    expect(templates(earlier?.lines)).toEqual([
      'record.prior_office',
      'record.body_line',
      'record.prior_office',
      'record.body_line',
      'record.side_line',
    ]);
    // The counted votes' years stay on the family; the line carries the membership's.
    expect(earlier?.years).toEqual({ from: 2021, to: 2021 });
    expect(earlier?.mCounted).toBe(7);
    expect(earlier?.reportTarget).toEqual({
      targetType: 'claim',
      targetKey: m.earlierFamilyClaimKey,
    });
    // The current family is unchanged by the earlier office.
    expect(families[0]?.mCounted).toBe(6);
    expect(families[0]?.lines[0]?.template).toBe('record.all_for');
  });

  it('clips earlier votes and absences to the reviewed days before recomputing the family', async () => {
    await m16();
    await db.execute(
      sql`update record_body_members set first_day = '2021-03-11', last_day = '2021-03-15'
          where body_id = ${m.earlierBodyId} and person_id = ${m.member.id}`,
    );
    await db.execute(
      sql`update position_claim_evidence set vote = 'absent', counted = false
          where claim_id = (select id from position_claims where source_key = ${m.earlierFamilyClaimKey})
            and ordinal in (1, 3)`,
    );
    await db.execute(
      sql`update position_claims set not_voting = 2 where source_key = ${m.earlierFamilyClaimKey}`,
    );
    const topic = topicOf(await record(m.member.id));
    expect(topic.listedCount).toBe(13);
    expect(topic.families[0]?.mCounted).toBe(6);
    expect(topic.families[1]).toMatchObject({
      mCounted: 4,
      notVoting: 1,
      heldCount: 0,
      advances: { for: 3, of: 4 },
      reverses: { of: 0 },
    });
    await db.execute(
      sql`update record_body_members set first_day = '2022-01-01', last_day = '2022-12-31'
          where body_id = ${m.earlierBodyId} and person_id = ${m.member.id}`,
    );
    const empty = await record(m.member.id);
    expect(empty.bodies[1]?.years).toBeNull();
    expect(topicOf(empty).families.map((family) => family.bodyKey)).toEqual(['us-house']);
  });

  it('an earlier body gives no line for measures the person sponsored there', async () => {
    await m16();
    const [family] = await db.execute<{ id: string }>(
      sql`select id from issue_families where source_key = ${f.familyKey}`,
      'objects',
    );
    for (const [index, body] of [
      { id: m.bodyId, sourceKey: m.bodyKey },
      { id: m.earlierBodyId, sourceKey: m.earlierBodyKey },
    ].entries()) {
      const measure = index === 0 ? m.measures[0] : m.earlierMeasures[0];
      const claim = await insertPositionClaim(db, {
        person: memberRef(),
        body,
        family: { id: family?.id ?? '', sourceKey: f.familyKey, issueId: f.issueId },
        kind: 'sponsorship',
      });
      await db.execute(
        sql`insert into position_claim_evidence
              (claim_id, ordinal, type, measure_id, measure_label_id, yes_means, counted)
            select ${claim.id}::uuid, 1, 'measure', l.measure_id, l.id, 'advances', true
            from measure_labels l where l.measure_id = ${measure?.id ?? ''}::uuid limit 1`,
      );
    }
    const families = topicOf(await record(m.member.id)).families;
    expect(families.map((item) => [item.bodyKey, item.kind]).sort()).toEqual([
      ['us-house', 'sponsorship'],
      ['us-house', 'votes'],
      ['zz-senate', 'prior_office_votes'],
    ]);
  });

  it('an earlier body shown listed gives its rows and no family', async () => {
    await m16({ earlierStage: 'listed' });
    const body = await record(m.member.id);
    expect(bodiesOf(body)).toEqual([
      ['us-house', 'current', 'directed'],
      ['zz-senate', 'prior_office', 'listed'],
    ]);
    const topic = topicOf(body);
    expect(topic.families.map((family) => family.bodyKey)).toEqual(['us-house']);
    // Eight rows of the House and seven of the senate.
    expect(topic.listedCount).toBe(15);
    expect(body.bodies[1]?.composition).toBeNull();
  });

  it('an earlier body has no summary and a directed one has its composition', async () => {
    await m16();
    const body = await record(m.member.id);
    const [current, earlier] = body.bodies;
    expect(current?.summary).not.toBeNull();
    expect(earlier?.summary).toBeNull();
    expect(templates(earlier?.composition)).toEqual(['record.composition']);
    expect(earlier?.memberCoverage).toBe('covered');
    expect(earlier?.years).toEqual({ from: 2021, to: 2021 });
    expect(templates(earlier?.lines)).toEqual(['record.as_of']);
    // The summary counts the House only.
    expect(current?.summary?.[0]?.values).toMatchObject({ count: 6, body: current?.name });
  });

  it('a candidate who served before shows that record under the body name', async () => {
    await m16();
    const body = await record(m.formerMemberCandidate.id);
    // Not "no votes in an office we cover": the House votes are listed below the line.
    expect(body.coverage).toBe('prior_office_only');
    expect(body.coverageLine).toEqual({ template: 'record.prior_office_only', values: {} });
    expect(bodiesOf(body)).toEqual([['us-house', 'prior_office', 'directed']]);
    expect(body.bodies[0]?.summary).toBeNull();
    expect(templates(body.footers)).toEqual([
      'record.footer_recorded_only',
      'record.footer_one_part',
    ]);
  });

  it("a council member's local body is a plain list", async () => {
    await m16();
    const body = await record(m.councilMember.id);
    expect(body.coverage).toBe('covered');
    expect(body.bodies).toHaveLength(1);
    expect(body.bodies[0]).toMatchObject({
      bodyKey: m.localBodyKey,
      tier: 'local',
      relation: 'current',
      stage: 'listed',
      summary: null,
      composition: null,
    });
    expect(body.topics.length).toBeGreaterThan(0);
    for (const topic of body.topics) {
      expect(topic.families).toEqual([]);
      expect(templates(topic.lines)).not.toContain('record.larger_bills');
    }
    expect(topicOf(body).listedCount).toBe(2);
  });

  it('a sheriff reads that the office casts no recorded votes', async () => {
    await m16();
    const body = await record(m.sheriff.id);
    expect(body.coverage).toBe('no_recorded_votes');
    expect(body.coverageLine).toEqual({ template: 'record.no_recorded_votes', values: {} });
    expect(body.bodies).toEqual([]);
    expect(body.footers).toEqual([]);
    expect(body.minutesUrl).toBeNull();
  });

  it('a school board member with no body reads documents only with no minutes link', async () => {
    await m16();
    const body = await record(m.schoolBoardMember.id);
    expect(body.coverage).toBe('documents_only');
    expect(body.coverageLine).toEqual({ template: 'record.documents_only', values: {} });
    expect(body.minutesUrl).toBeNull();
    expect(body.bodies).toEqual([]);
  });

  it('a council member of a body that publishes only documents gets its minutes link', async () => {
    await m16();
    const body = await record(m.tokenCouncilMember.id);
    expect(body.coverage).toBe('documents_only');
    expect(body.coverageLine).toEqual({ template: 'record.documents_only', values: {} });
    expect(body.minutesUrl).toBe('https://fixture.example.test/minutes');
    expect(body.bodies).toEqual([]);
  });

  it('a former senator running for mayor shows the senate votes, on every read of the record', async () => {
    await m16();
    const former = await insertFormerSenator(db, m, 'Former Senator');
    await runFor(db, former.id, 'mayor');
    await insertPersonQuote(db, {
      person: { id: former.id, sourceKey: former.key },
      issueId: f.issueId,
      pageDate: '2026-02-01',
    });
    const body = await record(former.id);
    expect(body.coverage).toBe('prior_office_only');
    expect(body.coverageLine).toEqual({ template: 'record.prior_office_only', values: {} });
    expect(bodiesOf(body)).toEqual([['zz-senate', 'prior_office', 'directed']]);
    expect(body.bodies[0]).toMatchObject({
      name: 'Fixture State Senate',
      summary: null,
      memberCoverage: 'covered',
      years: { from: 2021, to: 2021 },
    });
    expect(topicOf(body).listedCount).toBe(2);
    // The votes and nothing else: own words never show by an earlier office.
    expect(topicOf(body).ownWords).toBeNull();
    expect(topicOf(body).reply).toBeNull();
    expect(body.executive).toBeNull();
    expect(templates(body.footers)).toEqual([
      'record.footer_recorded_only',
      'record.footer_one_part',
    ]);
    const base = `/v1/people/${former.id}`;
    const votes = RecordVoteRowPageSchema.parse(
      await okBody(await testApp.request.get(`${base}/record/${f.issueId}/votes`)),
    );
    expect(votes.items.map((row) => row.bodyKey)).toEqual(['zz-senate', 'zz-senate']);
    await expectEnvelope(await testApp.request.get(`${base}/quotes`), 'not_found');
    // No current seat: no committees and no attendance, and not an unknown person either.
    expect(
      PersonServiceSchema.parse(await okBody(await testApp.request.get(`${base}/service`))),
    ).toEqual({
      personId: former.id,
      committees: [],
      attendance: [],
    });
    const lens = PersonIssueLensSchema.parse(
      await okBody(await testApp.request.get(`${base}/issues`)),
    );
    expect(lens.issues.find((row) => row.issueId === f.issueId)?.votes).toMatchObject({
      listed: 2,
      counted: null,
    });
    const detail = PersonDetailSchema.parse(await okBody(await testApp.request.get(base)));
    expect(detail.record).toEqual({
      coverage: 'prior_office_only',
      countedVotes: null,
      topicsWithCounts: null,
    });
    expect(detail.positions).toBeNull();
    expect(detail.trackRecord).toEqual({
      votes: {
        status: 'known',
        bodies: [
          {
            bodyKey: 'zz-senate',
            name: 'Fixture State Senate',
            relation: 'prior_office',
            years: { from: 2019, to: 2024 },
            votesCast: 2,
            incomplete: false,
          },
        ],
      },
      // No federal money scope or period is loaded for the former senator.
      funding: { status: 'not_known', period: null },
    });
  });

  it('a member who left with no new office keeps the family lines of the earlier office', async () => {
    await m16();
    await db.execute(
      sql`update officeholders set until = '2026-01-03' where person_id = ${m.member.id}::uuid`,
    );
    await db.execute(
      sql`delete from record_body_members
          where person_id = ${m.member.id}::uuid and body_id = ${m.bodyId}::uuid`,
    );
    const body = await record(m.member.id);
    expect(body.coverage).toBe('prior_office_only');
    expect(bodiesOf(body)).toEqual([['zz-senate', 'prior_office', 'directed']]);
    expect(body.bodies[0]?.summary).toBeNull();
    const families = topicOf(body).families;
    expect(families.map((family) => [family.kind, family.mCounted])).toEqual([
      ['prior_office_votes', 7],
    ]);
    expect(families[0]?.lines[0]?.template).toBe('record.prior_office');
    // A hold on an earlier vote's measure leaves the count at once.
    const held = m.earlierMeasures[0];
    await insertRecordHold(db, {
      targetType: 'measure_label',
      targetKey: held?.key ?? '',
      targetId: held?.id ?? '',
      measureId: held?.id ?? '',
    });
    expect(topicOf(await record(m.member.id)).families[0]?.mCounted).toBe(6);
  });

  it("a member whose scope's lists are off shows the earlier office and no own words", async () => {
    await m16();
    expect(topicOf(await record(m.member.id)).ownWords).not.toBeNull();
    await setRecordScopeRule(db, 'US', { lists: 'off', directions: 'off' });
    await on();
    const body = await record(m.member.id);
    expect(body.coverageLine).toEqual({ template: 'record.prior_office_only', values: {} });
    expect(bodiesOf(body)).toEqual([['zz-senate', 'prior_office', 'directed']]);
    expect(topicOf(body).listedCount).toBe(7);
    expect(topicOf(body).ownWords).toBeNull();
    await setRecordScopeRule(db, 'ZZ', { lists: 'off', directions: 'off' });
    await on();
    await expectEnvelope(await get(m.member.id), 'not_found');
  });

  it('a mayor with no body has no Record section', async () => {
    await m16();
    await expectEnvelope(await get(m.mayor.id), 'not_found');
  });

  it('a candidate for county clerk reads no covered office', async () => {
    await m16();
    const body = await record(m.clerkCandidate.id);
    expect(body.coverage).toBe('no_covered_office');
    expect(body.coverageLine).toEqual({ template: 'record.no_covered_office', values: {} });
    expect(body.bodies).toEqual([]);
    expect(body.footers).toEqual([]);
  });

  it('a body with no vote data reads its reason', async () => {
    await m16();
    const body = await record(m.noVoteDataMember.id);
    expect(body.coverage).toBe('no_vote_data');
    expect(body.coverageLine).toEqual({
      template: 'record.no_vote_data',
      values: { reason: 'Fixture: no roll calls are published' },
    });
    expect(body.bodies).toEqual([]);
  });

  it('a governor who served in a covered chamber reads no recorded votes and shows that chamber', async () => {
    await m16();
    const body = await record(m.governor.id);
    expect(body.coverage).toBe('no_recorded_votes');
    expect(body.coverageLine).toEqual({ template: 'record.no_recorded_votes', values: {} });
    expect(bodiesOf(body)).toEqual([['zz-senate', 'prior_office', 'directed']]);
    const topic = topicOf(body);
    expect(topic.listedCount).toBe(2);
    expect(topic.families).toEqual([]);
    expect(templates(body.footers)).toEqual([
      'record.footer_recorded_only',
      'record.footer_one_part',
    ]);
  });

  it('records off is 404 for every one of them', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    m = await insertM16RecordFixture(db);
    const people = [
      m.member,
      m.councilMember,
      m.sheriff,
      m.schoolBoardMember,
      m.tokenCouncilMember,
      m.clerkCandidate,
      m.formerMemberCandidate,
      m.noVoteDataMember,
      m.governor,
    ];
    for (const person of people) {
      await expectEnvelope(await get(person.id), 'not_found');
    }
    await on({ directions: ['US', 'ZZ'], lists: { US: 'on', ZZ: 'on' } });
    for (const person of people) {
      // okBody checks no-store and the forbidden keys.
      await record(person.id);
    }
  });

  it("the counts on the person's detail stay the current body's", async () => {
    await m16();
    const response = await testApp.request.get(`/v1/people/${m.member.slug}`);
    expect(response.status).toBe(200);
    const detail = PersonDetailSchema.parse(await response.json());
    expect(detail.record).toEqual({
      coverage: 'covered',
      countedVotes: 6,
      topicsWithCounts: 1,
    });
  });
});
