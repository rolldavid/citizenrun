import {
  getTestDb,
  insertDataBundle,
  insertFollow,
  insertIssueFamily,
  insertJurisdiction,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureVersion,
  insertMemberVote,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRecordBody,
  insertRecordHold,
  insertRollCall,
  insertUser,
  setRecordScopeRule,
  setUserIssues,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { readVoteOffices, voteRecipients } from './vote-recipients.ts';

// The recipients of a `new_votes` event (J-notify.event, `new_vote`; D-945 item 4, D-948): the
// current holders' offices among the bundle's roll calls, their followers, the issue filter and
// the holds.

const ISSUE_A = 'rent-housing';
const ISSUE_B = 'utility-bills';

type Ref = { id: string; sourceKey: string };

async function houseBody(stage = 'listed'): Promise<Ref> {
  const body = await insertRecordBody(getTestDb(), {
    congress: 'us-house',
    stage,
    listedOn: '2026-01-05',
  });
  return { id: body.id, sourceKey: body.sourceKey };
}

async function houseOffice(seats = 1): Promise<string> {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, { name: 'Fixture County', state: 'ZZ' });
  const office = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    officeTypeId: 'us-house',
    seats,
  });
  return office.id;
}

async function holderOf(officeId: string, name: string): Promise<Ref> {
  const db = getTestDb();
  const person = await insertPerson(db, { name });
  await insertOfficeholder(db, { personId: person.id, officeId });
  return { id: person.id, sourceKey: person.sourceKey };
}

/** A roll call of the body on a new measure, labelled on `issueId` when given. */
async function rollCallOf(
  body: Ref,
  voteDate: string,
  issueId: string | null = null,
  titled = true,
) {
  const db = getTestDb();
  const measure = await insertMeasure(db, {
    bodyId: body.id,
    ...(titled ? {} : { identifier: 'H.R. 77', title: 'H.R. 77' }),
  });
  const measureRef = { id: measure.id, sourceKey: measure.sourceKey };
  const version = await insertMeasureVersion(db, { measure: measureRef });
  if (issueId !== null) {
    const family = await insertIssueFamily(db, { issueId });
    await insertMeasureLabel(db, {
      version: { id: version.id, sourceKey: version.sourceKey, measureId: measure.id },
      family: { id: family.id, sourceKey: family.sourceKey, issueId },
    });
  }
  const rollCall = await insertRollCall(db, {
    body,
    measure: measureRef,
    version: { id: version.id, sourceKey: version.sourceKey },
    voteDate,
  });
  return { rollCall, measure, versionId: version.id };
}

async function votes(
  person: Ref,
  roll: Awaited<ReturnType<typeof rollCallOf>>,
  option = 'yes',
): Promise<void> {
  await insertMemberVote(getTestDb(), {
    rollCall: { id: roll.rollCall.id, measureVersionId: roll.versionId },
    person,
    option,
  });
}

async function follower(officeId: string): Promise<string> {
  const db = getTestDb();
  const user = await insertUser(db);
  await insertFollow(db, { followerId: user.id, targetType: 'office', targetId: officeId });
  return user.id;
}

async function bundleOf(rollCallIds: readonly string[], bodyKey = 'us-house'): Promise<string> {
  const bundle = await insertDataBundle(getTestDb(), {
    kind: 'records',
    stats: { new_roll_calls: { [bodyKey]: [...rollCallIds] } },
  });
  return bundle.id;
}

describe('voteRecipients', () => {
  it('a holder who did not vote in the roll calls yields no recipient', async () => {
    const body = await houseBody();
    const office = await houseOffice();
    await holderOf(office, 'Fixture Silent Holder');
    // Someone who holds no office cast the bundle's only vote.
    const outsider = await insertPerson(getTestDb(), { name: 'Fixture Outsider' });
    const roll = await rollCallOf(body, '2027-03-01');
    await votes({ id: outsider.id, sourceKey: outsider.sourceKey }, roll);
    await follower(office);
    const bundleId = await bundleOf([roll.rollCall.id]);
    expect(await voteRecipients(getTestDb(), { bundleId, bodyKey: 'us-house' })).toEqual([]);
  });

  it('two holders of a multi-seat office yield one row per office per follower with the right count', async () => {
    const body = await houseBody();
    const office = await houseOffice(2);
    const first = await holderOf(office, 'Fixture First Holder');
    const second = await holderOf(office, 'Fixture Second Holder');
    const older = await rollCallOf(body, '2027-03-01');
    const newer = await rollCallOf(body, '2027-03-02');
    // Both holders voted on the older roll call; only the first on the newer one.
    await votes(first, older);
    await votes(second, older, 'no');
    await votes(first, newer);
    const fans = [await follower(office), await follower(office)].sort();
    const bundleId = await bundleOf([older.rollCall.id, newer.rollCall.id]);
    const found = await voteRecipients(getTestDb(), { bundleId, bodyKey: 'us-house' });
    expect(found.map((each) => each.userId)).toEqual(fans);
    for (const each of found) {
      expect(each.officeId).toBe(office);
      // The headline is the newest vote; the row counts and dates its holder's votes.
      expect(each.plan).toEqual({
        personId: first.id,
        voteDate: '2027-03-02',
        rollCallCount: 2,
        issueIds: [],
        headlineRollCallId: newer.rollCall.id,
      });
    }
  });

  it('a follower with issues is kept only for the labelled votes on them', async () => {
    const db = getTestDb();
    const body = await houseBody();
    const office = await houseOffice();
    const holder = await holderOf(office, 'Fixture Holder');
    const onA = await rollCallOf(body, '2027-03-01', ISSUE_A);
    const unlabelled = await rollCallOf(body, '2027-03-02');
    await votes(holder, onA);
    await votes(holder, unlabelled);
    const picky = await follower(office);
    await setUserIssues(db, picky, [{ issueId: ISSUE_A }]);
    const elsewhere = await follower(office);
    await setUserIssues(db, elsewhere, [{ issueId: ISSUE_B }]);
    const bundleId = await bundleOf([onA.rollCall.id, unlabelled.rollCall.id]);
    const found = await voteRecipients(db, { bundleId, bodyKey: 'us-house' });
    expect(found.map((each) => [each.userId, each.plan])).toEqual([
      [
        picky,
        {
          personId: holder.id,
          voteDate: '2027-03-01',
          rollCallCount: 1,
          issueIds: [ISSUE_A],
          headlineRollCallId: onA.rollCall.id,
        },
      ],
    ]);
  });

  it('a vote worked out from the result is no news and is counted in none', async () => {
    const db = getTestDb();
    const body = await houseBody();
    const office = await houseOffice();
    const holder = await holderOf(office, 'Fixture Holder');
    const roll = await rollCallOf(body, '2027-03-01', ISSUE_A);
    await votes(holder, roll);
    await db.execute(sql`update roll_calls set vote_basis = 'tally_derived'`);
    const picky = await follower(office);
    await setUserIssues(db, picky, [{ issueId: ISSUE_A }]);
    await follower(office);
    // A load that brings only such votes tells nobody anything.
    const alone = await bundleOf([roll.rollCall.id]);
    expect(await voteRecipients(db, { bundleId: alone, bodyKey: 'us-house' })).toEqual([]);
    // Beside a recorded vote it is neither named nor counted, though it is the newer one.
    const recorded = await rollCallOf(body, '2027-02-27', ISSUE_A);
    await votes(holder, recorded);
    const both = await bundleOf([roll.rollCall.id, recorded.rollCall.id]);
    const found = await voteRecipients(db, { bundleId: both, bodyKey: 'us-house' });
    expect(found.map(({ plan }) => [plan.rollCallCount, plan.headlineRollCallId])).toEqual([
      [1, recorded.rollCall.id],
      [1, recorded.rollCall.id],
    ]);
  });

  it('a held member vote, a held label, a measure with no title and a body shown off are left out', async () => {
    const db = getTestDb();
    const body = await houseBody();
    const office = await houseOffice();
    const holder = await holderOf(office, 'Fixture Holder');
    const heldVote = await rollCallOf(body, '2027-03-01');
    const heldLabel = await rollCallOf(body, '2027-03-02', ISSUE_A);
    const shown = await rollCallOf(body, '2027-02-27');
    // The title only repeats the number, so no list shows the vote.
    const untitled = await rollCallOf(body, '2027-03-03', null, false);
    for (const roll of [heldVote, heldLabel, shown, untitled]) {
      await votes(holder, roll);
    }
    await insertRecordHold(db, {
      targetType: 'member_vote',
      targetId: heldVote.rollCall.id,
      personId: holder.id,
      measureId: heldVote.measure.id,
      targetKey: `${heldVote.rollCall.sourceKey}|${holder.sourceKey}`,
    });
    await insertRecordHold(db, {
      targetType: 'measure_label',
      targetId: heldLabel.measure.id,
      measureId: heldLabel.measure.id,
      targetKey: heldLabel.measure.sourceKey,
    });
    const bundleId = await bundleOf([
      heldVote.rollCall.id,
      heldLabel.rollCall.id,
      shown.rollCall.id,
      untitled.rollCall.id,
    ]);
    expect(await readVoteOffices(db, { bundleId, bodyKey: 'us-house' })).toEqual([
      {
        officeId: office,
        votes: [
          {
            rollCallId: shown.rollCall.id,
            personId: holder.id,
            voteDate: '2027-02-27',
            issueIds: [],
          },
        ],
      },
    ]);
    // The scope's lists turned off: nothing at all.
    await setRecordScopeRule(db, 'US', { lists: 'off' });
    expect(await readVoteOffices(db, { bundleId, bodyKey: 'us-house' })).toEqual([]);
  });

  it("another body's key, a past holder and an id the bundle does not list read nothing", async () => {
    const db = getTestDb();
    const body = await houseBody();
    const office = await houseOffice();
    const past = await insertPerson(db, { name: 'Fixture Past Holder' });
    await insertOfficeholder(db, { personId: past.id, officeId: office, until: '2027-01-03' });
    const roll = await rollCallOf(body, '2027-03-01');
    await votes({ id: past.id, sourceKey: past.sourceKey }, roll);
    await follower(office);
    const listed = await bundleOf([roll.rollCall.id]);
    expect(await voteRecipients(db, { bundleId: listed, bodyKey: 'us-house' })).toEqual([]);
    const other = await bundleOf([roll.rollCall.id], 'us-senate');
    expect(await readVoteOffices(db, { bundleId: other, bodyKey: 'us-senate' })).toEqual([]);
  });
});
