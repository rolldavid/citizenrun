import { ISSUE_IDS, newId } from '@citizenrun/shared';
import type { MemberVoteOption } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  captureStatements,
  getTestDb,
  insertDonorEntity,
  insertFinanceFilerLink,
  insertIssueFamily,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureSponsor,
  insertMeasureVersion,
  insertMemberVote,
  insertMoneyPersonCycle,
  insertMoneyReceipt,
  insertMoneyWinBenchmark,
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
import {
  winBenchmarkGroupKey,
  winBenchmarkRow,
  winBenchmarkRows,
  winPathMoneyRows,
  winPathRecordRows,
  winPathSummaryRows,
} from './win-path.ts';
import type { WinPathRecordPerson } from './win-path.ts';

// The record reads of the win path: the newest rows per issue, what is listed, own words, and the
// statements they cost.

const ISSUE_A = ISSUE_IDS[0];
const ISSUE_B = ISSUE_IDS[1];
const ISSUE_C = ISSUE_IDS[2];

type Setup = {
  db: Db;
  body: RecordRef;
  person: RecordRef;
  families: Record<string, FamilyRef>;
};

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

type VoteOptions = {
  family: FamilyRef | null;
  date: string;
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
    person: s.person,
    option: o.option ?? 'yes',
  });
  return { measureId: measure.id, measureKey: measure.sourceKey, rollCallKey: rollCall.sourceKey };
}

function personOf(s: Setup, ownWords = true): WinPathRecordPerson {
  return { personId: s.person.id, bodyIds: [s.body.id], executiveScopes: [], ownWords };
}

function familyOf(s: Setup, issueId: string): FamilyRef {
  const family = s.families[issueId];
  if (family === undefined) {
    throw new Error('no family');
  }
  return family;
}

/**
 * Three bills of the body labelled on the family's issue, each signed by the person as a federal
 * executive: one plain (the oldest), one under an active hold and one an active override withdraws.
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

describe('winPathRecordRows', () => {
  it('latest votes per issue, newest first, limited', async () => {
    const s = await setup();
    const a = familyOf(s, ISSUE_A);
    const voted: Array<{ measureId: string; rollCallKey: string }> = [];
    for (const date of ['2025-01-10', '2025-03-10', '2025-02-10', '2025-04-10']) {
      voted.push(await vote(s, { family: a, date, option: 'no' }));
    }
    const keys = voted.map((row) => row.rollCallKey);
    await vote(s, { family: familyOf(s, ISSUE_B), date: '2024-06-01' });
    // A sponsored measure on B, dated by its earliest version, is newer than B's vote.
    const sponsored = await insertMeasure(s.db, { bodyId: s.body.id });
    const version = await insertMeasureVersion(s.db, {
      measure: { id: sponsored.id, sourceKey: sponsored.sourceKey },
      versionDate: '2025-05-01',
    });
    await insertMeasureLabel(s.db, {
      version: { id: version.id, sourceKey: version.sourceKey, measureId: sponsored.id },
      family: familyOf(s, ISSUE_B),
    });
    await insertMeasureSponsor(s.db, {
      measure: { id: sponsored.id, sourceKey: sponsored.sourceKey },
      person: s.person,
    });

    const rows = await winPathRecordRows(s.db, {
      people: [personOf(s)],
      issueIds: [ISSUE_A, ISSUE_B],
      limit: 3,
    });
    const onA = rows.latest.filter((row) => row.issueId === ISSUE_A);
    expect(onA.map((row) => row.date)).toEqual(['2025-04-10', '2025-03-10', '2025-02-10']);
    expect(onA[0]).toMatchObject({
      personId: s.person.id,
      kind: 'vote',
      option: 'no',
      rollCallKey: keys[3],
      memberVoteKey: `${keys[3] ?? ''}|${s.person.sourceKey}`,
    });
    expect(onA[0]?.sourceUrl).toMatch(/^https:\/\//);
    expect(onA[0]?.measureUrl).toMatch(/^https:\/\//);
    const onB = rows.latest.filter((row) => row.issueId === ISSUE_B);
    expect(onB.map((row) => [row.kind, row.date])).toEqual([
      ['sponsored', '2025-05-01'],
      ['vote', '2024-06-01'],
    ]);
    expect(onB[0]).toMatchObject({
      identifier: sponsored.identifier,
      option: null,
      memberVoteKey: null,
      measureSlug: sponsored.slug,
    });

    // A held member vote is left out and the next one takes its place.
    await insertRecordHold(s.db, {
      targetType: 'member_vote',
      targetKey: `${keys[3] ?? ''}|${s.person.sourceKey}`,
      personId: s.person.id,
      measureId: voted[3]?.measureId ?? null,
    });
    const held = await winPathRecordRows(s.db, {
      people: [personOf(s)],
      issueIds: [ISSUE_A],
      limit: 3,
    });
    expect(held.latest.map((row) => row.date)).toEqual(['2025-03-10', '2025-02-10', '2025-01-10']);
  });

  it('an executive act under a hold or a withdrawal is left out of the newest rows', async () => {
    const s = await setup();
    await signedActs(s, familyOf(s, ISSUE_A));
    const rows = await winPathRecordRows(s.db, {
      people: [{ ...personOf(s), executiveScopes: ['US'] }],
      issueIds: [ISSUE_A],
      limit: 3,
    });
    // Only the plain act, the oldest of the three, is among the newest rows.
    expect(rows.latest.map((row) => [row.kind, row.date])).toEqual([['executive', '2025-01-10']]);
  });

  it('listed count per issue', async () => {
    const s = await setup();
    for (const date of ['2025-01-10', '2025-02-10', '2025-03-10']) {
      await vote(s, { family: familyOf(s, ISSUE_A), date });
    }
    const held = await vote(s, { family: familyOf(s, ISSUE_A), date: '2025-04-10' });
    await vote(s, { family: familyOf(s, ISSUE_B), date: '2025-01-10' });
    // A hold leaves the row out of the newest rows, never out of what is listed.
    await insertRecordHold(s.db, {
      targetType: 'measure_label',
      targetKey: held.measureKey,
      measureId: held.measureId,
    });
    const rows = await winPathRecordRows(s.db, {
      people: [personOf(s)],
      issueIds: [ISSUE_A, ISSUE_B, ISSUE_C],
      limit: 1,
    });
    const count = (issueId: string): number =>
      rows.listed.filter((row) => row.issueId === issueId).reduce((sum, row) => sum + row.count, 0);
    expect(count(ISSUE_A)).toBe(4);
    expect(count(ISSUE_B)).toBe(1);
    expect(count(ISSUE_C)).toBe(0);
    expect(rows.listed.find((row) => row.issueId === ISSUE_A)).toMatchObject({
      bodyId: s.body.id,
      familyId: familyOf(s, ISSUE_A).id,
    });
    expect(rows.latest.filter((row) => row.issueId === ISSUE_A).map((row) => row.date)).toEqual([
      '2025-03-10',
    ]);
  });

  it('current own words only', async () => {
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

    const rows = await winPathRecordRows(s.db, {
      people: [personOf(s)],
      issueIds: [ISSUE_A, ISSUE_B, ISSUE_C],
      limit: 3,
    });
    expect(rows.quotes).toEqual([
      {
        personId: s.person.id,
        issueId: ISSUE_A,
        sourceKey: current.sourceKey,
        quote: current.quote,
        sourceUrl: current.sourceUrl,
        pageDate: '2026-01-15',
        checkedAt: current.checkedAt,
      },
    ]);
    // A person whose own words do not show has none read.
    const withheld = await winPathRecordRows(s.db, {
      people: [personOf(s, false)],
      issueIds: [ISSUE_A],
      limit: 3,
    });
    expect(withheld.quotes).toEqual([]);
  });

  it('four statements for three issues', async () => {
    const s = await setup();
    for (const issueId of [ISSUE_A, ISSUE_B, ISSUE_C]) {
      await vote(s, { family: familyOf(s, issueId), date: '2025-01-10' });
      await insertPersonQuote(s.db, { person: s.person, issueId });
    }
    const one = await captureStatements(() =>
      winPathRecordRows(s.db, { people: [personOf(s)], issueIds: [ISSUE_A], limit: 3 }),
    );
    const three = await captureStatements(() =>
      winPathRecordRows(s.db, {
        people: [personOf(s), personOf(s)],
        issueIds: [ISSUE_A, ISSUE_B, ISSUE_C],
        limit: 3,
      }),
    );
    expect(three.statements.length).toBeLessThanOrEqual(4);
    expect(three.statements.length).toBe(one.statements.length);
    for (const statement of three.statements) {
      expect(statement.trimStart().startsWith('/* win-path-record */')).toBe(true);
    }
    expect(three.result.quotes).toHaveLength(3);
    expect(new Set(three.result.latest.map((row) => row.issueId)).size).toBe(3);
    // Nothing to read sends nothing.
    const none = await captureStatements(() =>
      winPathRecordRows(s.db, { people: [personOf(s)], issueIds: [], limit: 3 }),
    );
    expect(none.statements).toEqual([]);
  });

  it('a vote worked out from the result is under no issue', async () => {
    const s = await setup();
    await vote(s, { family: familyOf(s, ISSUE_A), date: '2025-01-10' });
    await vote(s, { family: familyOf(s, ISSUE_A), date: '2025-02-10' });
    await s.db.execute(
      sql`update roll_calls set vote_basis = 'tally_derived' where vote_date = '2025-02-10'`,
    );
    const rows = await winPathRecordRows(s.db, {
      people: [personOf(s)],
      issueIds: [ISSUE_A],
      limit: 3,
    });
    expect(rows.latest.map((row) => row.date)).toEqual(['2025-01-10']);
    expect(rows.listed.map((row) => row.count)).toEqual([1]);
  });

  it('a vote on an untagged measure is not listed', async () => {
    const s = await setup();
    await vote(s, { family: null, date: '2025-01-10' });
    await vote(s, { family: familyOf(s, ISSUE_A), date: '2025-02-10', titleOnly: true });
    const rows = await winPathRecordRows(s.db, {
      people: [personOf(s)],
      issueIds: [ISSUE_A],
      limit: 3,
    });
    expect(rows.latest).toEqual([]);
    expect(rows.listed).toEqual([]);
  });
});

// The money reads of the win path: the holders' periods, their spending rows, the office group's
// benchmark, and the statements they cost.

const SPENDING = ['ie_support', 'ie_oppose', 'comm_cost_support', 'comm_cost_oppose', 'ec'];
const CANDIDATE_A = 'H9ZZ00001';
const CANDIDATE_B = 'H9ZZ00002';

type Holder = { id: string; sourceKey: string };

async function holder(db: Db, name: string): Promise<Holder> {
  const person = await insertPerson(db, { name });
  return { id: person.id, sourceKey: person.sourceKey };
}

/** One spending row of `channel` about `candidate` in 2026 of `cents`, from a new fixture committee. */
async function spend(
  db: Db,
  candidate: string,
  channel: 'ie_support' | 'ie_oppose',
  cents: number,
): Promise<string> {
  const entity = await insertDonorEntity(db);
  const committee = entity.fecCommitteeId ?? '';
  const sourceKey = `fec:2026:${candidate}:${committee}:${channel}`;
  await insertMoneyReceipt(db, {
    entity: { id: entity.id, sourceKey: entity.sourceKey, fecCommitteeId: entity.fecCommitteeId },
    channel,
    candidateId: candidate,
    recipientCommitteeId: null,
    recipientKind: null,
    election: 'general',
    electionYear: 2026,
    builtFrom: 'ie_file',
    amountNetCents: cents,
    grossCents: cents,
    sourceKey,
  });
  return sourceKey;
}

describe('winPathSummaryRows', () => {
  it("a summary's cites resolve to the person's listed rows on its issue, and no other", async () => {
    const s = await setup();
    const voted = await vote(s, { family: familyOf(s, ISSUE_A), date: '2025-02-10', option: 'no' });
    const onB = await vote(s, { family: familyOf(s, ISSUE_B), date: '2025-02-11' });
    const titleOnly = await vote(s, {
      family: familyOf(s, ISSUE_A),
      date: '2025-02-12',
      titleOnly: true,
    });
    const sponsored = await insertMeasure(s.db, { bodyId: s.body.id });
    const version = await insertMeasureVersion(s.db, {
      measure: { id: sponsored.id, sourceKey: sponsored.sourceKey },
    });
    await insertMeasureLabel(s.db, {
      version: { id: version.id, sourceKey: version.sourceKey, measureId: sponsored.id },
      family: familyOf(s, ISSUE_A),
    });
    await insertMeasureSponsor(s.db, {
      measure: { id: sponsored.id, sourceKey: sponsored.sourceKey },
      person: s.person,
    });
    const quote = await insertPersonQuote(s.db, { person: s.person, issueId: ISSUE_A });
    const other = await insertPerson(s.db);
    const voteKey = `${voted.rollCallKey}|${s.person.sourceKey}`;
    const sponsorKey = `${sponsored.sourceKey}|${s.person.sourceKey}`;
    const unresolved = [
      `${voted.rollCallKey}|${other.sourceKey}`,
      `${onB.rollCallKey}|${s.person.sourceKey}`,
      `${titleOnly.rollCallKey}|${s.person.sourceKey}`,
      'fixture-no-such-key',
    ];
    const office = await insertOffice(s.db, { officeTypeId: 'state-house' });
    await insertOfficeholder(s.db, { personId: s.person.id, officeId: office.id });
    const stored = await insertPositionSummary(s.db, {
      person: s.person,
      issueId: ISSUE_A,
      tier: 2,
      sentences: [
        { text: 'Fixture sentence one.', cites: [voteKey, sponsorKey] },
        { text: 'Fixture sentence two.', cites: [quote.sourceKey, ...unresolved] },
      ],
    });
    await insertPositionSummary(s.db, { person: other, issueId: ISSUE_A });

    const rows = await winPathSummaryRows(s.db, {
      personId: s.person.id,
      issueIds: [ISSUE_A, ISSUE_B],
    });
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row).toMatchObject({
      personId: s.person.id,
      issueId: ISSUE_A,
      inputHash: stored.inputHash,
      tier: 2,
      currentTiers: [2],
      model: 'fixture-model',
      sentences: stored.sentences,
    });
    expect(row?.generatedAt.toISOString()).toBe(stored.generatedAt.toISOString());
    const byKey = new Map(row?.cites.map((cite) => [cite.key, cite]));
    expect([...byKey.keys()].sort()).toEqual([voteKey, sponsorKey, quote.sourceKey].sort());
    expect(byKey.get(voteKey)).toMatchObject({
      kind: 'vote',
      bodyId: s.body.id,
      measureKey: voted.measureKey,
      quote: null,
    });
    expect(byKey.get(voteKey)?.sourceUrl).toMatch(/^https:\/\//);
    expect(byKey.get(sponsorKey)).toMatchObject({
      kind: 'sponsored',
      bodyId: s.body.id,
      measureKey: sponsored.sourceKey,
      measureSlug: sponsored.slug,
      identifier: sponsored.identifier,
    });
    expect(byKey.get(quote.sourceKey)).toMatchObject({
      kind: 'own_words',
      quote: quote.quote,
      sourceUrl: quote.sourceUrl,
    });

    // A vote worked out from the result is no cite.
    await s.db.execute(sql`update roll_calls set vote_basis = 'tally_derived'`);
    const [after] = await winPathSummaryRows(s.db, {
      personId: s.person.id,
      issueIds: [ISSUE_A, ISSUE_B],
    });
    expect(after?.cites.map((cite) => cite.key).sort()).toEqual(
      [sponsorKey, quote.sourceKey].sort(),
    );
  });

  it('a cited executive act under a hold or a withdrawal does not resolve', async () => {
    const s = await setup();
    const acts = await signedActs(s, familyOf(s, ISSUE_A));
    await insertPositionSummary(s.db, {
      person: s.person,
      issueId: ISSUE_A,
      cites: [acts.plain, acts.held, acts.withdrawn],
    });
    const rows = await winPathSummaryRows(s.db, { personId: s.person.id, issueIds: [ISSUE_A] });
    expect(rows[0]?.cites.map((cite) => [cite.key, cite.kind, cite.scope])).toEqual([
      [acts.plain, 'executive', 'US'],
    ]);
  });

  it('a person with no office and no race has no tier, and no issue reads nothing', async () => {
    const s = await setup();
    await insertPositionSummary(s.db, { person: s.person, issueId: ISSUE_A });
    const rows = await winPathSummaryRows(s.db, { personId: s.person.id, issueIds: [ISSUE_A] });
    expect(rows.map((row) => row.currentTiers)).toEqual([[]]);
    const federal = await insertOffice(s.db, { officeTypeId: 'us-house' });
    await insertOfficeholder(s.db, { personId: s.person.id, officeId: federal.id });
    const seated = await winPathSummaryRows(s.db, { personId: s.person.id, issueIds: [ISSUE_A] });
    expect(seated.map((row) => row.currentTiers)).toEqual([[1]]);
    const none = await captureStatements(() =>
      winPathSummaryRows(s.db, { personId: s.person.id, issueIds: [] }),
    );
    expect(none.statements).toEqual([]);
    const one = await captureStatements(() =>
      winPathSummaryRows(s.db, { personId: s.person.id, issueIds: [ISSUE_A, ISSUE_B, ISSUE_C] }),
    );
    expect(one.statements).toHaveLength(1);
    expect(one.statements[0]?.trimStart().startsWith('/* win-path-record */')).toBe(true);
  });
});

describe('winPathMoneyRows', () => {
  it('default period rows for two holders', async () => {
    const db = getTestDb();
    const a = await holder(db, 'Fixture Holder A');
    const b = await holder(db, 'Fixture Holder B');
    for (const person of [a, b]) {
      for (const cycle of [2024, 2026]) {
        await insertMoneyPersonCycle(db, {
          person,
          cycle,
          coverage: 'covered',
          campaignReportFiled: cycle === 2024,
          totalReceiptsCents: cycle * 100,
          candidateContributionsCents: 500,
          candidateLoansCents: 0,
        });
      }
    }
    // Another scope's row of the same person is not read.
    await insertMoneyPersonCycle(db, {
      person: a,
      scope: 'ZZ',
      cycle: 2026,
      windowFrom: '2025-01-01',
      windowTo: '2026-12-31',
    });
    const rows = await winPathMoneyRows(db, {
      people: [
        { personId: a.id, scope: 'federal' },
        { personId: b.id, scope: 'federal' },
      ],
      spendingChannels: [],
    });
    expect(rows.spending).toEqual([]);
    expect(rows.cycles).toHaveLength(4);
    for (const person of [a, b]) {
      const own = rows.cycles.filter((row) => row.personId === person.id);
      expect(own.map((row) => [row.scope, row.cycle])).toEqual([
        ['federal', 2026],
        ['federal', 2024],
      ]);
      expect(own[1]).toMatchObject({
        campaignReportFiled: true,
        coverage: 'covered',
        totalReceiptsCents: 202_400,
        candidateContributionsCents: 500,
        candidateLoansCents: 0,
      });
      expect(own[1]?.checkedAt).toBeInstanceOf(Date);
    }
    // The state scope is read when asked for.
    const state = await winPathMoneyRows(db, {
      people: [{ personId: a.id, scope: 'ZZ' }],
      spendingChannels: [],
    });
    expect(state.cycles.map((row) => [row.scope, row.cycle])).toEqual([['ZZ', 2026]]);
  });

  it('spending rows per channel', async () => {
    const db = getTestDb();
    const a = await holder(db, 'Fixture Holder A');
    const link = await insertFinanceFilerLink(db, { person: a, fecCandidateId: CANDIDATE_A });
    const support = await spend(db, CANDIDATE_A, 'ie_support', 10_000);
    const oppose = await spend(db, CANDIDATE_A, 'ie_oppose', 4_000);
    // Another candidate's spending is not the person's.
    await spend(db, CANDIDATE_B, 'ie_support', 9_000);
    const rows = await winPathMoneyRows(db, {
      people: [{ personId: a.id, scope: 'federal' }],
      spendingChannels: SPENDING,
    });
    const byKey = new Map(rows.spending.map((row) => [row.key, row]));
    expect([...byKey.keys()].sort()).toEqual([oppose, support].sort());
    expect(byKey.get(support)).toMatchObject({
      personId: a.id,
      scope: 'federal',
      cycle: 2026,
      channel: 'ie_support',
      linkKey: link.sourceKey,
      amountNetCents: 10_000,
      smallGroup: false,
    });
    expect(byKey.get(oppose)).toMatchObject({ channel: 'ie_oppose', amountNetCents: 4_000 });
    // Only the channels asked for are read.
    const supportOnly = await winPathMoneyRows(db, {
      people: [{ personId: a.id, scope: 'federal' }],
      spendingChannels: ['ie_support'],
    });
    expect(supportOnly.spending.map((row) => row.key)).toEqual([support]);
  });
});

describe('winBenchmarkRows', () => {
  it('the state benchmark first, then national', async () => {
    const db = getTestDb();
    // A state group with a median is read before the national row.
    await insertMoneyWinBenchmark(db, { state: 'ZZ', sample: 6, medianReceiptsCents: 40_000_000 });
    await insertMoneyWinBenchmark(db, { state: null, sample: 50, medianReceiptsCents: 90_000_000 });
    expect(
      await winBenchmarkRow(db, { scope: 'federal', officeTypeId: 'us-house', state: 'ZZ' }),
    ).toMatchObject({
      state: 'ZZ',
      groupLevel: 'state',
      sample: 6,
      medianReceiptsCents: 40_000_000,
      cycles: [2026, 2024],
    });
    // A state group under the floor falls back to the national row.
    await insertMoneyWinBenchmark(db, { state: 'ZY', sample: 3, medianReceiptsCents: null });
    expect(
      await winBenchmarkRow(db, { scope: 'federal', officeTypeId: 'us-house', state: 'ZY' }),
    ).toMatchObject({ state: null, groupLevel: 'national', medianReceiptsCents: 90_000_000 });
    // With no national row, the state row under the floor is read as it is.
    await insertMoneyWinBenchmark(db, {
      scope: 'ZX',
      officeTypeId: 'state-house',
      level: 'state',
      state: 'ZX',
      sample: 2,
      medianReceiptsCents: null,
    });
    expect(
      await winBenchmarkRow(db, { scope: 'ZX', officeTypeId: 'state-house', state: 'ZX' }),
    ).toMatchObject({ state: 'ZX', sample: 2, medianReceiptsCents: null });
    // A Senate group is national; a group with no row is left out.
    await insertMoneyWinBenchmark(db, {
      officeTypeId: 'us-senate',
      state: null,
      sample: 20,
      medianReceiptsCents: 800_000_000,
    });
    const senate = { scope: 'federal', officeTypeId: 'us-senate', state: 'ZZ' };
    const none = { scope: 'ZW', officeTypeId: 'state-house', state: 'ZW' };
    const read = await winBenchmarkRows(db, [senate, none]);
    expect(read.get(winBenchmarkGroupKey(senate))).toMatchObject({
      officeTypeId: 'us-senate',
      state: null,
      groupLevel: 'national',
    });
    expect(read.has(winBenchmarkGroupKey(none))).toBe(false);
  });
});

describe('the money reads', () => {
  it('three statements for three holders', async () => {
    const db = getTestDb();
    const people: Holder[] = [];
    for (const [index, candidate] of [CANDIDATE_A, CANDIDATE_B, 'H9ZZ00003'].entries()) {
      const person = await holder(db, `Fixture Holder ${String(index)}`);
      await insertMoneyPersonCycle(db, { person, coverage: 'covered', campaignReportFiled: true });
      await insertFinanceFilerLink(db, { person, fecCandidateId: candidate });
      await spend(db, candidate, 'ie_support', 1_000);
      people.push(person);
    }
    await insertMoneyWinBenchmark(db);
    const read = (count: number) =>
      captureStatements(async () => {
        const rows = await winPathMoneyRows(db, {
          people: people.slice(0, count).map((p) => ({ personId: p.id, scope: 'federal' })),
          spendingChannels: SPENDING,
        });
        const benchmarks = await winBenchmarkRows(
          db,
          people.slice(0, count).map(() => ({
            scope: 'federal',
            officeTypeId: 'us-house',
            state: 'ZZ',
          })),
        );
        return { rows, benchmarks };
      });
    const one = await read(1);
    const three = await read(3);
    expect(three.statements).toHaveLength(3);
    expect(one.statements).toHaveLength(3);
    for (const statement of three.statements) {
      expect(statement.trimStart().startsWith('/* win-path-money */')).toBe(true);
    }
    expect(three.result.rows.cycles).toHaveLength(3);
    expect(three.result.rows.spending).toHaveLength(3);
    expect(three.result.benchmarks.size).toBe(1);
    // Nothing to read sends nothing.
    const none = await captureStatements(async () => {
      await winPathMoneyRows(db, { people: [], spendingChannels: SPENDING });
      await winBenchmarkRows(db, []);
    });
    expect(none.statements).toEqual([]);
  });
});
