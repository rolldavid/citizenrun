import { ISSUE_IDS, newId } from '@citizenrun/shared';
import type { MemberVoteOption } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  captureStatements,
  getTestDb,
  insertIssueFamily,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureSponsor,
  insertMeasureVersion,
  insertMemberVote,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPersonQuote,
  insertPositionSummary,
  insertRecordBody,
  insertRecordHold,
  insertRecordOverride,
  insertRollCall,
} from '../testing/index.ts';
import type { FamilyRef, RecordRef } from '../testing/index.ts';
import { personPositionRows } from './positions.ts';
import type { PositionPerson } from './positions.ts';

// The reads behind a person's positions on the office page's rows and the person page: the
// stored summaries, the facts per person and issue, the current own words, and what they cost.

const ISSUE_A = ISSUE_IDS[0];
const ISSUE_B = ISSUE_IDS[1];
const ISSUE_C = ISSUE_IDS[2];

type Setup = { db: Db; body: RecordRef; person: RecordRef; families: Record<string, FamilyRef> };

async function setup(): Promise<Setup> {
  const db = getTestDb();
  const body = await insertRecordBody(db, { stage: 'listed', listedOn: '2026-06-01' });
  const person = await insertPerson(db, { name: 'Fixture Holder' });
  const families: Record<string, FamilyRef> = {};
  for (const issueId of [ISSUE_A, ISSUE_B, ISSUE_C]) {
    const family = await insertIssueFamily(db, { issueId });
    families[issueId] = { id: family.id, sourceKey: family.sourceKey, issueId };
  }
  return {
    db,
    body: { id: body.id, sourceKey: body.sourceKey },
    person: { id: person.id, sourceKey: person.sourceKey },
    families,
  };
}

function familyOf(s: Setup, issueId: string): FamilyRef {
  const family = s.families[issueId];
  if (family === undefined) {
    throw new Error('no family');
  }
  return family;
}

type VoteOptions = {
  family: FamilyRef | null;
  date: string;
  person?: RecordRef;
  option?: MemberVoteOption;
  titleOnly?: boolean;
};

/** A measure of the body, labelled on the family's issue unless `family` is null, with the person's vote. */
async function vote(
  s: Setup,
  o: VoteOptions,
): Promise<{ measureId: string; measureKey: string; rollCallKey: string }> {
  const measure = await insertMeasure(s.db, { bodyId: s.body.id });
  const version = await insertMeasureVersion(s.db, {
    measure: { id: measure.id, sourceKey: measure.sourceKey },
  });
  const versionRef = { id: version.id, sourceKey: version.sourceKey, measureId: measure.id };
  if (o.family !== null) {
    await insertMeasureLabel(
      s.db,
      o.titleOnly === true
        ? {
            version: versionRef,
            family: o.family,
            familyId: null,
            yesMeans: null,
            clean: null,
            binding: null,
            quoteSource: 'title',
            method: 'title_only',
            model: null,
          }
        : { version: versionRef, family: o.family },
    );
  }
  const rollCall = await insertRollCall(s.db, {
    body: s.body,
    measure: { id: measure.id, sourceKey: measure.sourceKey },
    version: { id: version.id, sourceKey: version.sourceKey },
    voteDate: o.date,
  });
  await insertMemberVote(s.db, {
    rollCall: { id: rollCall.id, measureVersionId: null },
    person: o.person ?? s.person,
    option: o.option ?? 'yes',
  });
  return { measureId: measure.id, measureKey: measure.sourceKey, rollCallKey: rollCall.sourceKey };
}

/** A measure of the body the person sponsored as primary, labelled on the family's issue, first dated `date`. */
async function sponsor(s: Setup, family: FamilyRef, date: string): Promise<{ key: string }> {
  const measure = await insertMeasure(s.db, { bodyId: s.body.id });
  const version = await insertMeasureVersion(s.db, {
    measure: { id: measure.id, sourceKey: measure.sourceKey },
    versionDate: date,
  });
  await insertMeasureLabel(s.db, {
    version: { id: version.id, sourceKey: version.sourceKey, measureId: measure.id },
    family,
  });
  await insertMeasureSponsor(s.db, {
    measure: { id: measure.id, sourceKey: measure.sourceKey },
    person: s.person,
  });
  return { key: measure.sourceKey };
}

function personOf(s: Setup, person: RecordRef = s.person, ownWords = true): PositionPerson {
  return { personId: person.id, bodyIds: [s.body.id], executiveScopes: [], ownWords };
}

/**
 * Three bills of the body labelled on the family's issue, each signed by the person as a federal
 * executive: one plain, one under an active hold and one an active override withdraws.
 */
async function signedActs(
  s: Setup,
  family: FamilyRef,
): Promise<{ plain: string; held: string; withdrawn: string }> {
  const office = await insertOffice(s.db, { officeTypeId: 'us-president' });
  const signed = async (date: string): Promise<{ id: string; key: string }> => {
    const measure = await insertMeasure(s.db, { bodyId: s.body.id });
    const version = await insertMeasureVersion(s.db, {
      measure: { id: measure.id, sourceKey: measure.sourceKey },
    });
    await insertMeasureLabel(s.db, {
      version: { id: version.id, sourceKey: version.sourceKey, measureId: measure.id },
      family,
    });
    const id = newId();
    const key = `exec:US:bill_signed:${measure.sourceKey}`;
    await s.db.execute(
      sql`insert into executive_actions (
            id, source_key, kind, scope, office_id, person_id, holder_basis, holder_conflict,
            measure_key, measure_id, identifier, title, action_date, action_text, source_url,
            checked_at)
          values (
            ${id}::uuid, ${key}, 'bill_signed', 'US', ${office.id}::uuid, ${s.person.id}::uuid,
            'term_dates', false, ${measure.sourceKey}, ${measure.id}::uuid, null,
            'Fixture act', ${date}::date, 'Fixture words', 'https://fixture.example.gov/acts/',
            '2026-12-01T12:00:00Z'::timestamptz)`,
    );
    return { id, key };
  };
  const plain = await signed('2025-01-10');
  const held = await signed('2025-02-10');
  const withdrawn = await signed('2025-03-10');
  await insertRecordHold(s.db, {
    targetType: 'executive_action',
    targetKey: held.key,
    targetId: held.id,
    personId: s.person.id,
  });
  await insertRecordOverride(s.db, {
    targetType: 'executive_action',
    targetKey: withdrawn.key,
    targetId: withdrawn.id,
    personId: s.person.id,
    action: 'withdraw',
    value: { target_type: 'executive_action', action: 'withdraw' },
  });
  return { plain: plain.key, held: held.key, withdrawn: withdrawn.key };
}

describe('personPositionRows', () => {
  it('three statements for twenty people and three issues', async () => {
    const s = await setup();
    const people: RecordRef[] = [s.person];
    for (let n = 1; n < 20; n += 1) {
      const person = await insertPerson(s.db, { name: `Fixture Person ${String(n)}` });
      people.push({ id: person.id, sourceKey: person.sourceKey });
    }
    for (const [index, person] of people.entries()) {
      const issueId = [ISSUE_A, ISSUE_B, ISSUE_C][index % 3] ?? ISSUE_A;
      await vote(s, { family: familyOf(s, issueId), date: '2025-01-10', person });
      await insertPersonQuote(s.db, { person, issueId });
    }
    await insertPositionSummary(s.db, { person: s.person, issueId: ISSUE_A });
    const query = (list: readonly RecordRef[], issueIds: readonly string[]) => ({
      people: list.map((person) => personOf(s, person)),
      issueIds,
    });
    const one = await captureStatements(() =>
      personPositionRows(s.db, query(people.slice(0, 1), [ISSUE_A])),
    );
    const twenty = await captureStatements(() =>
      personPositionRows(s.db, query(people, [ISSUE_A, ISSUE_B, ISSUE_C])),
    );
    expect(twenty.statements).toHaveLength(3);
    expect(one.statements).toHaveLength(3);
    for (const statement of twenty.statements) {
      expect(statement.trimStart().startsWith('/* positions */')).toBe(true);
    }
    expect(twenty.result.facts).toHaveLength(60);
    expect(twenty.result.quotes).toHaveLength(20);
    expect(twenty.result.summaries.map((row) => row.personId)).toEqual([s.person.id]);
    // Every issue reads the same three statements.
    const every = await captureStatements(() =>
      personPositionRows(s.db, { people: [personOf(s)], issueIds: null }),
    );
    expect(every.statements).toHaveLength(3);
    // Nothing to read sends nothing.
    for (const empty of [query([], [ISSUE_A]), query(people, [])]) {
      expect((await captureStatements(() => personPositionRows(s.db, empty))).statements).toEqual(
        [],
      );
    }
  });

  it('counts by kind and the newest row per person and issue', async () => {
    const s = await setup();
    const a = familyOf(s, ISSUE_A);
    await vote(s, { family: a, date: '2025-01-10', option: 'no' });
    const newest = await vote(s, { family: a, date: '2025-03-10', option: 'no' });
    const held = await vote(s, { family: a, date: '2025-04-10' });
    await insertRecordHold(s.db, {
      targetType: 'member_vote',
      targetKey: `${held.rollCallKey}|${s.person.sourceKey}`,
      personId: s.person.id,
      measureId: held.measureId,
    });
    const sponsored = await sponsor(s, a, '2025-02-01');
    const onB = await sponsor(s, familyOf(s, ISSUE_B), '2025-05-01');
    await vote(s, { family: familyOf(s, ISSUE_B), date: '2025-04-01' });
    const other = await insertPerson(s.db);
    await vote(s, { family: a, date: '2025-06-01', person: other });

    const rows = await personPositionRows(s.db, {
      people: [personOf(s), personOf(s, other)],
      issueIds: [ISSUE_A, ISSUE_B, ISSUE_C],
    });
    const factsOf = (personId: string, issueId: string) =>
      rows.facts.find((row) => row.personId === personId && row.issueId === issueId);
    // The held vote stays listed, as the Record section lists it, and leaves the shown items.
    expect(factsOf(s.person.id, ISSUE_A)).toMatchObject({
      listedCount: 3,
      votes: 2,
      bills: 1,
      latest: {
        kind: 'vote',
        date: '2025-03-10',
        option: 'no',
        memberVoteKey: `${newest.rollCallKey}|${s.person.sourceKey}`,
        measureKey: newest.measureKey,
      },
    });
    expect(factsOf(s.person.id, ISSUE_B)).toMatchObject({
      listedCount: 1,
      votes: 1,
      bills: 1,
      latest: { kind: 'sponsored', date: '2025-05-01', memberVoteKey: null, measureKey: onB.key },
    });
    expect(factsOf(s.person.id, ISSUE_C)).toMatchObject({
      listedCount: 0,
      votes: 0,
      bills: 0,
      latest: null,
    });
    expect(factsOf(other.id, ISSUE_A)).toMatchObject({ listedCount: 1, votes: 1, bills: 0 });
    expect(factsOf(s.person.id, ISSUE_A)?.topicName).toEqual(expect.any(String));
    expect(rows.facts.some((row) => row.latest?.measureKey === sponsored.key)).toBe(false);
    // A person read in no body has no vote or sponsored measure counted.
    const outside = await personPositionRows(s.db, {
      people: [{ personId: s.person.id, bodyIds: [], executiveScopes: [], ownWords: true }],
      issueIds: [ISSUE_A],
    });
    expect(outside.facts).toMatchObject([{ listedCount: 0, votes: 0, bills: 0, latest: null }]);
  });

  it('the current own words only', async () => {
    const s = await setup();
    const current = await insertPersonQuote(s.db, { person: s.person, issueId: ISSUE_A });
    await insertPersonQuote(s.db, {
      person: s.person,
      issueId: ISSUE_A,
      pageDate: '2025-01-15',
      replacedBy: current.id,
    });
    const voted = await insertRollCall(s.db, { body: s.body });
    await insertPersonQuote(s.db, { person: s.person, issueId: ISSUE_B, rollCallId: voted.id });
    await insertPersonQuote(s.db, { person: s.person, issueId: ISSUE_C, pageDate: null });

    const rows = await personPositionRows(s.db, { people: [personOf(s)], issueIds: null });
    expect(rows.quotes).toEqual([
      {
        personId: s.person.id,
        issueId: ISSUE_A,
        sourceKey: current.sourceKey,
        quote: current.quote,
        sourceUrl: current.sourceUrl,
        pageDate: '2026-01-15',
      },
    ]);
    // A person whose own words do not show has none read, and no statement is sent for them.
    const withheld = await captureStatements(() =>
      personPositionRows(s.db, { people: [personOf(s, s.person, false)], issueIds: [ISSUE_A] }),
    );
    expect(withheld.result.quotes).toEqual([]);
    expect(withheld.statements).toHaveLength(2);
  });

  it('a vote worked out from the result is under no issue', async () => {
    const s = await setup();
    await vote(s, { family: familyOf(s, ISSUE_A), date: '2025-01-10' });
    await vote(s, { family: familyOf(s, ISSUE_A), date: '2025-02-10' });
    await s.db.execute(
      sql`update roll_calls set vote_basis = 'tally_derived' where vote_date = '2025-02-10'`,
    );
    const rows = await personPositionRows(s.db, { people: [personOf(s)], issueIds: [ISSUE_A] });
    expect(rows.facts).toMatchObject([
      { issueId: ISSUE_A, listedCount: 1, votes: 1, latest: { date: '2025-01-10' } },
    ]);
  });

  it('a row on an untagged measure is not counted', async () => {
    const s = await setup();
    await vote(s, { family: null, date: '2025-01-10' });
    await vote(s, { family: familyOf(s, ISSUE_A), date: '2025-02-10', titleOnly: true });
    const rows = await personPositionRows(s.db, { people: [personOf(s)], issueIds: [ISSUE_A] });
    expect(rows.facts).toMatchObject([
      { issueId: ISSUE_A, listedCount: 0, votes: 0, bills: 0, latest: null },
    ]);
  });

  it('an executive act under a hold or a withdrawal is neither counted nor a resolved cite', async () => {
    const s = await setup();
    const acts = await signedActs(s, familyOf(s, ISSUE_A));
    await insertPositionSummary(s.db, {
      person: s.person,
      issueId: ISSUE_A,
      cites: [acts.plain, acts.held, acts.withdrawn],
    });
    const rows = await personPositionRows(s.db, {
      people: [{ ...personOf(s), executiveScopes: ['US'] }],
      issueIds: [ISSUE_A],
    });
    expect(rows.facts).toMatchObject([{ issueId: ISSUE_A, votes: 0, bills: 1 }]);
    expect(rows.summaries[0]?.cites.map((cite) => [cite.key, cite.kind, cite.scope])).toEqual([
      [acts.plain, 'executive', 'US'],
    ]);
  });

  it("each person's summary comes with its tiers now and its cites resolved", async () => {
    const s = await setup();
    const voted = await vote(s, { family: familyOf(s, ISSUE_A), date: '2025-02-10' });
    const other = await insertPerson(s.db);
    const office = await insertOffice(s.db, { officeTypeId: 'state-house' });
    await insertOfficeholder(s.db, { personId: s.person.id, officeId: office.id });
    const voteKey = `${voted.rollCallKey}|${s.person.sourceKey}`;
    const othersKey = `${voted.rollCallKey}|${other.sourceKey}`;
    await insertPositionSummary(s.db, {
      person: s.person,
      issueId: ISSUE_A,
      tier: 2,
      sentences: [{ text: 'Fixture sentence.', cites: [voteKey, othersKey] }],
    });
    await insertPositionSummary(s.db, {
      person: { id: other.id, sourceKey: other.sourceKey },
      issueId: ISSUE_A,
      sentences: [{ text: 'Fixture sentence.', cites: [othersKey] }],
    });
    await insertPositionSummary(s.db, { person: s.person, issueId: ISSUE_B });
    const rows = await personPositionRows(s.db, {
      people: [personOf(s), personOf(s, { id: other.id, sourceKey: other.sourceKey })],
      issueIds: [ISSUE_A],
    });
    const mine = rows.summaries.find((row) => row.personId === s.person.id);
    expect(mine).toMatchObject({ issueId: ISSUE_A, tier: 2, currentTiers: [2] });
    // Another person's vote never resolves as this person's cite.
    expect(mine?.cites.map((cite) => [cite.key, cite.kind])).toEqual([[voteKey, 'vote']]);
    const theirs = rows.summaries.find((row) => row.personId === other.id);
    expect(theirs?.cites).toEqual([]);
    expect(theirs?.currentTiers).toEqual([]);
    expect(rows.summaries).toHaveLength(2);

    // A vote worked out from the result is no cite.
    await s.db.execute(sql`update roll_calls set vote_basis = 'tally_derived'`);
    const after = await personPositionRows(s.db, { people: [personOf(s)], issueIds: [ISSUE_A] });
    expect(after.summaries.map((row) => row.cites)).toEqual([[]]);
  });
});
