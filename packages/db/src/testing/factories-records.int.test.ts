import { civicId } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  FIXTURE_RECORD_ISSUE_ID,
  getTestDb,
  insertEntityTopicLink,
  insertIssueFamily,
  insertIssueMoneyList,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureSponsor,
  insertMeasureVersion,
  insertMemberVote,
  insertPersonQuote,
  insertPersonReply,
  insertPositionClaim,
  insertPositionClaimEvidence,
  insertRecordBody,
  insertRecordBodyMember,
  insertRollCall,
  makeEntityTopicLink,
  makeIssueFamily,
  makeIssueMoneyList,
  makeMeasure,
  makeMeasureLabel,
  makeMeasureSponsor,
  makeMeasureVersion,
  makeMemberVote,
  makePersonQuote,
  makePersonReply,
  makePositionClaim,
  makePositionClaimEvidence,
  makeRecordBody,
  makeRecordBodyMember,
  makeRollCall,
  seqLetters,
  setRecordScopeRule,
} from './index.ts';
import { uuidFloorAt } from './ids.ts';

const NOW = new Date('2026-06-15T12:00:00.000Z');
const TODAY = '2026-06-15';

// The record tables a factory can write, counted together.
async function recordRowCount(): Promise<number> {
  const [row] = await getTestDb().execute<{ n: number }>(
    sql`select ((select count(*) from record_bodies) + (select count(*) from issue_families)
             + (select count(*) from measures) + (select count(*) from measure_versions)
             + (select count(*) from measure_labels) + (select count(*) from measure_sponsors)
             + (select count(*) from roll_calls) + (select count(*) from member_votes)
             + (select count(*) from position_claims) + (select count(*) from position_claim_evidence)
             + (select count(*) from record_body_members) + (select count(*) from person_quotes)
             + (select count(*) from person_replies) + (select count(*) from entity_topic_links)
             + (select count(*) from issue_money_lists) + (select count(*) from people)
             + (select count(*) from users) + (select count(*) from donor_entities))::int as n`,
    'objects',
  );
  return row?.n ?? -1;
}

describe('the record factories', () => {
  it('the fixture issue is the first issue by sort', async () => {
    const [first] = await getTestDb().execute<{ id: string }>(
      sql`select id from issues order by sort limit 1`,
      'objects',
    );
    expect(FIXTURE_RECORD_ISSUE_ID).toBe(first?.id);
  });

  it('letters are bijective base 26', () => {
    expect([1, 2, 26, 27, 28, 52, 53, 702, 703].map(seqLetters)).toEqual([
      'a',
      'b',
      'z',
      'aa',
      'ab',
      'az',
      'ba',
      'zz',
      'aaa',
    ]);
    expect(() => seqLetters(0)).toThrow(RangeError);
  });

  it('each insert writes a complete row with only defaults', async () => {
    const db = getTestDb();
    const ctx = { now: NOW };

    const body = await insertRecordBody(db);
    expect(body).toMatchObject({
      tier: 'state',
      scope: 'ZZ',
      state: 'ZZ',
      officeTypeIds: ['state-house'],
      coverage: 'votes',
      stage: 'off',
      auditStatus: 'none',
      officialHosts: ['fixture.example.test'],
      jurisdictionId: null,
      listedOn: null,
      composition: null,
      retiredAt: null,
    });
    expect(body.sourceKey).toMatch(/^zz-fixture-[a-z]+$/);
    expect(body.name).toMatch(/^Fixture Body [0-9]+$/);
    expect(body.sort % 10).toBe(0);
    expect(body.id).toBe(civicId('record_bodies', body.sourceKey));

    const family = await insertIssueFamily(db);
    expect(family).toMatchObject({
      issueId: FIXTURE_RECORD_ISSUE_ID,
      issueTopicName: 'Fixture issue topic',
      exclusions: [],
      version: '2026.1',
      country: null,
      topicNameEs: null,
    });
    expect(family.sourceKey).toMatch(
      new RegExp(`^${FIXTURE_RECORD_ISSUE_ID}\\.fixture-family-[0-9]+$`),
    );
    expect(family.id).toBe(civicId('issue_families', family.sourceKey));

    const measure = await insertMeasure(db);
    expect(measure).toMatchObject({
      scope: 'US',
      session: '999',
      measureType: 'bill',
      bodyId: null,
      fieldMeta: {},
    });
    expect(measure.sourceKey).toMatch(/^congress:200:hr:[0-9]+$/);
    expect(measure.sourceUrl).toMatch(/^https:\/\/fixture\.example\.test\/measures\/[0-9]+$/);

    const version = await insertMeasureVersion(db);
    expect(version).toMatchObject({
      versionCode: 'ih',
      textBasis: 'whole',
      textSha256: 'a'.repeat(64),
      textChars: 1000,
      versionDate: null,
      sourceUrl: null,
    });
    expect(version.sourceKey).toMatch(/^congress:200:hr:[0-9]+@ih$/);

    const label = await insertMeasureLabel(db, {}, ctx);
    expect(label).toMatchObject({
      method: 'two_pass',
      yesMeans: 'advances',
      clean: 'clean',
      binding: true,
      quoteSource: 'text',
      status: 'tagged',
      rubricVersion: '2026.1',
      model: 'fixture-model',
      country: null,
      cleanQuote: null,
      auditedOn: null,
    });
    expect(label.checkedAt.getTime()).toBe(NOW.getTime());
    expect(label.sourceKey).toMatch(
      /^congress:200:hr:[0-9]+@ih\|[a-z-]+\|[a-z-]+\.fixture-family-[0-9]+$/,
    );

    const sponsor = await insertMeasureSponsor(db);
    expect(sponsor.role).toBe('primary');

    const rollCall = await insertRollCall(db, {}, ctx);
    expect(rollCall).toMatchObject({
      voteDate: TODAY,
      session: '999-1',
      motionText: 'On passage',
      kind: 'passage',
      yesRelation: 'for_measure',
      contest: 'contested',
      yesCount: 60,
      noCount: 40,
      result: 'Passed',
      passed: true,
      notCountedReason: null,
      partyTallies: null,
    });
    expect(rollCall.measureVersionId).not.toBeNull();
    expect(rollCall.sourceKey).toMatch(/^house:200:1:[0-9]+$/);

    const vote = await insertMemberVote(db, {}, ctx);
    expect(vote.option).toBe('yes');

    const claim = await insertPositionClaim(db, {}, ctx);
    expect(claim).toMatchObject({
      kind: 'votes',
      advancesFor: 1,
      advancesOf: 1,
      reversesFor: 0,
      reversesOf: 0,
      kSide: 1,
      mCounted: 1,
      category: null,
      windowFrom: TODAY,
      windowTo: TODAY,
      ruleVersion: 'r2',
      officeId: null,
    });
    expect(claim.sourceKey).toMatch(/\|zz-fixture-[a-z]+\|[a-z-]+\.fixture-family-[0-9]+\|votes$/);

    const evidence = await insertPositionClaimEvidence(db, {}, ctx);
    expect(evidence).toMatchObject({
      ordinal: 1,
      type: 'roll_call',
      vote: 'yes',
      yesMeans: 'advances',
      counted: true,
      measureId: null,
      moneyReceiptId: null,
      personQuoteId: null,
    });
    const [claimOf] = await db.execute<{ person_id: string }>(
      sql`select person_id from position_claims where id = ${evidence.claimId}`,
      'objects',
    );
    expect(evidence.personId).toBe(claimOf?.person_id);

    const member = await insertRecordBodyMember(db);
    expect(member).toMatchObject({
      firstDay: '2025-01-03',
      lastDay: null,
      isCurrent: true,
      rollCallsInService: 100,
      rollCallsLinked: 100,
      complete: true,
      votesCast: 90,
    });

    const quote = await insertPersonQuote(db, {}, ctx);
    expect(quote).toMatchObject({
      issueId: FIXTURE_RECORD_ISSUE_ID,
      sourceKind: 'official_site',
      pageDate: '2026-01-15',
      rollCallId: null,
      replacedBy: null,
    });
    expect(quote.sourceKey).toMatch(new RegExp(`\\|${FIXTURE_RECORD_ISSUE_ID}\\|[0-9a-f]{16}$`));

    const reply = await insertPersonReply(db);
    expect(reply.issueId).toBe(FIXTURE_RECORD_ISSUE_ID);

    const link = await insertEntityTopicLink(db, {}, ctx);
    expect(link).toMatchObject({
      issueId: FIXTURE_RECORD_ISSUE_ID,
      basis: 'name',
      term: 'FIXTURE',
      status: 'listed',
      method: 'term_scan',
      reviewedOn: TODAY,
      quote: null,
      savedCopySha256: null,
    });
    expect(link.sourceKey).toMatch(
      new RegExp(`^fec:C999999[0-9]{2}\\|${FIXTURE_RECORD_ISSUE_ID}$`),
    );

    const list = await insertIssueMoneyList(db, {}, ctx);
    expect(list).toMatchObject({
      issueId: FIXTURE_RECORD_ISSUE_ID,
      sourceKey: FIXTURE_RECORD_ISSUE_ID,
      subject: 'Fixture subject',
      scanTerms: ['FIXTURE'],
      exclusions: [],
      queuedCount: 0,
      listedCount: 0,
      rejectedCount: 0,
      equalTreatment: null,
      approvedOn: null,
    });
  });

  it("insertPersonReply's body carries the marker", async () => {
    const reply = await insertPersonReply(getTestDb());
    expect(reply.body).toContain(marker());
    const createdAt = new Date('2026-06-15T12:00:00.000Z');
    expect(makePersonReply({ createdAt }).id.slice(0, 13)).toBe(
      uuidFloorAt(createdAt).slice(0, 13),
    );
  });

  it('each make writes nothing', async () => {
    const made = [
      makeRecordBody(),
      makeIssueFamily(),
      makeMeasure(),
      makeMeasureVersion(),
      makeMeasureLabel(),
      makeMeasureSponsor(),
      makeRollCall(),
      makeMemberVote(),
      makePositionClaim(),
      makePositionClaimEvidence(),
      makeRecordBodyMember(),
      makePersonQuote(),
      makePersonReply(),
      makeEntityTopicLink(),
      makeIssueMoneyList(),
    ];
    expect(made).toHaveLength(15);
    expect(await recordRowCount()).toBe(0);
  });

  it('a congress body is a chamber of Congress', async () => {
    const senate = await insertRecordBody(getTestDb(), { congress: 'us-senate' });
    expect(senate).toMatchObject({
      tier: 'congress',
      scope: 'US',
      state: null,
      sourceKey: 'us-senate',
      officeTypeIds: ['us-senate'],
    });
  });

  it('a scope rule needs its row', async () => {
    await expect(setRecordScopeRule(getTestDb(), 'ZZ', { lists: 'off' })).rejects.toThrow(
      RangeError,
    );
  });
});
