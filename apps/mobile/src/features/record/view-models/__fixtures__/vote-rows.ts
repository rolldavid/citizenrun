import type { PersonVoteRow } from '@citizenrun/shared';

import { HOUSE, LEE, NEWER_LINE, TOPIC_B, line } from '../record-fixture-builders';
import type { FixtureBody } from '../record-fixture-builders';
import { dayBefore, votedOnTopic, votedWithNoTopic } from '../vote-fixture-builders';

// Rows of all of a person's votes, shared by the Record section's fixtures and the list's own. Every
// person, body and measure is invented.

/** The invented town's council, a body of the local tier. */
export const COUNCIL: FixtureBody = {
  key: 'legistar:fixture-town',
  name: 'Fixture Town Council',
  scope: 'ZZ',
};

const COUNCIL_HOST = 'council.example.org';

type Tally = { yes: number; no: number };

/** One vote of the town council: no topic, and "Approved" where it passed with no dissent. */
function councilVote(
  n: number,
  o: { title: string; motion: string; tally: Tally; back: number; option?: 'yes' | 'no' },
): PersonVoteRow {
  const { yes, no } = o.tally;
  const unanimous = no === 0;
  const row = votedWithNoTopic({ n, person: LEE, body: COUNCIL });
  return {
    ...row,
    date: dayBefore(o.back),
    measure: { ...row.measure, identifier: `2025-${String(n)}`, title: o.title },
    motion: o.motion,
    option: o.option ?? 'yes',
    tallies: { yes, no, present: null, notVoting: null },
    partyTallies: null,
    contest: unanimous ? 'unanimous' : 'contested',
    localLine: unanimous ? line('record.approved_unanimous', { yes, no }) : null,
    links: [
      {
        kind: 'roll_call',
        url: `https://${COUNCIL_HOST}/items/${String(n)}`,
        host: COUNCIL_HOST,
      },
    ],
  };
}

/** The votes of Lee Fixture, a town council member: none has a topic. */
export const COUNCIL_VOTES: readonly PersonVoteRow[] = [
  councilVote(140, {
    title: 'Resurfacing contract for Fixture Avenue',
    motion: 'Approve the contract',
    tally: { yes: 7, no: 0 },
    back: 0,
  }),
  councilVote(139, {
    title: 'Minutes of the regular meeting of May 20',
    motion: 'Approve the minutes',
    tally: { yes: 7, no: 0 },
    back: 0,
  }),
  councilVote(131, {
    title: 'Ordinance on hours at the fixture dog park',
    motion: 'Adopt on second reading',
    tally: { yes: 4, no: 3 },
    back: 14,
    option: 'no',
  }),
  councilVote(127, {
    title: 'Appointment to the fixture library board',
    motion: 'Confirm the appointment',
    tally: { yes: 6, no: 1 },
    back: 14,
  }),
];

/** A council vote worked out from its result: no "Approved", for the counts are not the record's. */
function workedOutVote(n: number, o: Parameters<typeof councilVote>[1]): PersonVoteRow {
  return {
    ...councilVote(n, o),
    voteBasis: 'tally_derived',
    tallyBasis: 'tally_derived',
    localLine: null,
  };
}

/**
 * Votes of the same council whose record gives only the result (D-1138): worked out from it and from
 * who was present, beside one the record names.
 */
export const WORKED_OUT_VOTES: readonly PersonVoteRow[] = [
  workedOutVote(152, {
    title: 'Purchase of two fixture snow plows',
    motion: 'Approve the purchase',
    tally: { yes: 7, no: 0 },
    back: 0,
  }),
  ...COUNCIL_VOTES.slice(2, 3),
  {
    ...workedOutVote(125, {
      title: 'Lease of the fixture ferry landing',
      motion: 'Approve the lease',
      tally: { yes: 6, no: 0 },
      back: 28,
    }),
    option: 'absent',
  },
];

/** The votes of Dana Fixture, a state senator who sat in the house before: with and without a topic. */
export const SENATOR_VOTES: readonly PersonVoteRow[] = [
  votedOnTopic({ n: 101 }),
  votedWithNoTopic({ n: 144, date: dayBefore(1), option: 'no' }),
  votedOnTopic({
    n: 102,
    topic: TOPIC_B,
    date: dayBefore(3),
    option: 'not_voting',
    counted: false,
  }),
  votedWithNoTopic({ n: 143, date: dayBefore(8), contest: 'unanimous' }),
  votedWithNoTopic({ n: 142, date: '2022-03-04', body: HOUSE }),
];

/** Votes of the same senator that were of a special kind, with results as sources write them. */
export const KINDS_OF_VOTES: readonly PersonVoteRow[] = [
  votedWithNoTopic({
    n: 149,
    motion: 'Motion to table the amendment',
    kind: 'procedure',
    plainWords: line('record.procedural_vote'),
    tallies: { yes: 46, no: 3, present: 0, notVoting: 1 },
    partyTallies: null,
    contest: 'lopsided',
    result: 'pass',
  }),
  votedWithNoTopic({
    n: 148,
    date: dayBefore(2),
    motion: 'Motion to proceed to consideration',
    kind: 'procedure',
    plainWords: line('record.procedural_vote'),
    option: 'no',
    result: 'fail',
  }),
  votedOnTopic({
    n: 147,
    date: dayBefore(5),
    tallies: { yes: 47, no: 2, present: 0, notVoting: 1 },
    partyTallies: null,
    contest: 'lopsided',
    result: 'PASSED',
  }),
];

/** A vote held after a report: what it was on stays, the notice stands in the vote's place. */
export const HELD_VOTE: PersonVoteRow = votedWithNoTopic({
  n: 145,
  option: null,
  underReview: true,
});

/** A vote with a line this build has no words for. */
export const NEWER_VOTE: PersonVoteRow = votedWithNoTopic({ n: 146, plainWords: NEWER_LINE });
