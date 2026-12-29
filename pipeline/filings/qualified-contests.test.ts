import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyContestQualifierScope,
  compareBallotContestSnapshots,
  evaluateCountyBallotFeed,
  normalizeElectionDay,
  parseLiteralJsonp,
} from './qualified-contests.ts';
import type {
  ContestCrosswalkEntry,
  CountyBallotFeed,
  CountyElectionMetadata,
} from './qualified-contests.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'macoupin');
const ELECTION_JSONP = readFileSync(
  join(FIXTURES_DIR, 'macoupin-eid24-election-2026-12-27.jsonp'),
  'utf8',
);
const BALLOT_JSONP = readFileSync(
  join(FIXTURES_DIR, 'macoupin-eid24-ballot-2026-12-27.jsonp'),
  'utf8',
);

const MACOUPIN_CROSSWALK: readonly ContestCrosswalkEntry[] = [
  {
    contestTitle: 'Carlinville CUSD #1 Board Member',
    unitKey: 'census:179058',
    slug: 'il-carlinville-community-unit-school-district-1-board-of-education',
    districtKey: 'tiger:unsd:1708430',
    officeSeats: 7,
  },
  {
    contestTitle: 'Northwestern CUSD #2 Board Member',
    unitKey: 'census:203103',
    slug: 'il-northwestern-community-unit-school-district-2-board-of-education',
    districtKey: 'tiger:unsd:1730540',
    officeSeats: 7,
  },
  {
    contestTitle: 'Mt Olive CUSD #5 Board Member',
    unitKey: 'census:179060',
    slug: 'il-mount-olive-community-unit-school-district-5-board-of-education',
    districtKey: 'tiger:unsd:1727180',
    officeSeats: 7,
  },
  {
    contestTitle: 'Staunton CUSD #6 Board Member - 2 year unexpired term',
    unitKey: 'census:116331',
    slug: 'il-staunton-community-unit-school-district-6-board-of-education',
    districtKey: 'tiger:unsd:1737590',
    officeSeats: 7,
  },
  {
    contestTitle: 'Staunton CUSD #6 Board Member',
    unitKey: 'census:116331',
    slug: 'il-staunton-community-unit-school-district-6-board-of-education',
    districtKey: 'tiger:unsd:1737590',
    officeSeats: 7,
  },
  {
    contestTitle: 'Gillespie CUSD #7 Board Member',
    unitKey: 'census:116330',
    slug: 'il-gillespie-community-unit-school-district-7-board-of-education',
    districtKey: 'tiger:unsd:1716680',
    officeSeats: 7,
  },
  {
    contestTitle: 'Bunker Hill CUSD #8 Board Member - 2 year unexpired term',
    unitKey: 'census:179057',
    slug: 'il-bunker-hill-community-unit-school-district-8-board-of-education',
    districtKey: 'tiger:unsd:1707770',
    officeSeats: 7,
  },
  {
    contestTitle: 'Bunker Hill CUSD #8 Board Member',
    unitKey: 'census:179057',
    slug: 'il-bunker-hill-community-unit-school-district-8-board-of-education',
    districtKey: 'tiger:unsd:1707770',
    officeSeats: 7,
  },
  {
    contestTitle: 'Southwestern CUSD #9 Board Member',
    unitKey: 'census:179061',
    slug: 'il-southwestern-community-unit-school-district-9-board-of-education',
    districtKey: 'tiger:unsd:1731500',
    officeSeats: 7,
  },
  {
    contestTitle: 'North Mac CUSD #34 Board Member District 1',
    unitKey: 'census:228286',
    slug: 'il-north-mac-community-unit-school-district-34-board-of-education',
    districtKey: 'tiger:unsd:1701403',
    officeSeats: 7,
  },
  {
    contestTitle: 'North Mac CUSD #34 Board Member District 3',
    unitKey: 'census:228286',
    slug: 'il-north-mac-community-unit-school-district-34-board-of-education',
    districtKey: 'tiger:unsd:1701403',
    officeSeats: 7,
  },
  {
    contestTitle: 'North Mac CUSD #34 Board Member District 6',
    unitKey: 'census:228286',
    slug: 'il-north-mac-community-unit-school-district-34-board-of-education',
    districtKey: 'tiger:unsd:1701403',
    officeSeats: 7,
  },
  {
    contestTitle: 'North Mac CUSD #34 Board Member District 7',
    unitKey: 'census:228286',
    slug: 'il-north-mac-community-unit-school-district-34-board-of-education',
    districtKey: 'tiger:unsd:1701403',
    officeSeats: 7,
  },
];

describe('Macoupin County qualified-contest guard and acceptance-set separation', () => {
  const election = parseLiteralJsonp(ELECTION_JSONP) as CountyElectionMetadata;
  const ballot = parseLiteralJsonp(BALLOT_JSONP) as CountyBallotFeed;

  it('pins jurisdiction, day, and contest IDs and separates both distinct groups of 29 candidates', () => {
    const evaluated = evaluateCountyBallotFeed({
      state: 'IL',
      jurisdictionKey: 'census:179055',
      expectedEid: 24,
      expectedElectionDay: '2027-04-06',
      election,
      ballot,
      crosswalk: MACOUPIN_CROSSWALK,
    });

    expect(evaluated.eid).toBe('24');
    expect(evaluated.electionDay).toBe('2027-04-06');
    expect(evaluated.acceptanceSets.totalContests).toBe(13);
    expect(evaluated.acceptanceSets.totalCandidates).toBe(34);
    expect(evaluated.acceptanceSets.ordinaryTermContests).toBe(7);
    expect(evaluated.acceptanceSets.remainderTermContests).toBe(2);
    expect(evaluated.acceptanceSets.divisionContests).toBe(4);
    expect(evaluated.acceptanceSets.emptyContests).toBe(1);

    // Two distinct groups of 29 differing by five candidates in each direction:
    // - 29 ordinary-term candidates (24 within-limit + 5 Gillespie exceeds-limit)
    // - 29 within-limit nonempty candidates (24 ordinary + 2 remainder + 3 division)
    expect(evaluated.acceptanceSets.ordinaryTermCandidates).toHaveLength(29);
    expect(evaluated.acceptanceSets.withinLimitNonemptyCandidates).toHaveLength(29);
    expect(evaluated.acceptanceSets.intersectionCount).toBe(24);
    expect(evaluated.acceptanceSets.ordinaryOnlyCount).toBe(5);
    expect(evaluated.acceptanceSets.withinLimitOnlyCount).toBe(5);
    expect(evaluated.acceptanceSets.ordinaryExceedsLimitCandidates).toHaveLength(5);
    expect(evaluated.acceptanceSets.qualifiedHeldCandidates).toHaveLength(5);

    // Gillespie's five candidates for four choices remain ordinary filings without unopposed flags.
    const gillespie = evaluated.contests.find((c) => c.contest_id === '2816');
    expect(gillespie).toMatchObject({
      vote_for: 4,
      candidate_count: 5,
      scope: 'regular',
      limit_tag: 'exceeds_limit',
      action: 'attach_candidacy',
      unopposed_inferred: false,
    });

    // Five qualified candidates (2 remainder + 3 numbered divisions) stay out of ordinary matching.
    expect(
      evaluated.acceptanceSets.qualifiedHeldCandidates.map((c) => c.contest_id).sort(),
    ).toEqual(['2819', '2820', '2821', '2822', '2823']);

    // North Mac Division 7 is held as an empty source list without inferring vacancy or nobody filed.
    const northMac7 = evaluated.contests.find((c) => c.contest_id === '2824');
    expect(northMac7).toMatchObject({
      scope: 'division',
      limit_tag: 'empty_list',
      action: 'review_empty',
      candidate_count: 0,
      inferred_vacancy: false,
      unopposed_inferred: false,
    });

    // Carlinville CUSD 1 partial regular election: 4 of 7 modeled seats up, 3 remain untouched.
    const carlinville = evaluated.contests.find((c) => c.contest_id === '2812');
    expect(carlinville).toMatchObject({
      unit_key: 'census:179058',
      district_key: 'tiger:unsd:1708430',
      slug: 'il-carlinville-community-unit-school-district-1-board-of-education',
      vote_for: 4,
      office_seats: 7,
      untouched_seats: 3,
      candidate_count: 4,
      action: 'attach_candidacy',
      unopposed_inferred: false,
    });
    for (const cand of evaluated.candidates) {
      expect(cand.links_to_contest_only).toBe(true);
    }
  });

  it('compares complete snapshots order-independently and routes mutations to distinct review paths', () => {
    const evaluated = evaluateCountyBallotFeed({
      state: 'IL',
      jurisdictionKey: 'census:179055',
      expectedEid: 24,
      expectedElectionDay: '2027-04-06',
      election,
      ballot,
      crosswalk: MACOUPIN_CROSSWALK,
    });

    // Identical or reordered candidate lists compare unchanged.
    const reordered = new Map(evaluated.snapshot);
    const carlinville = reordered.get('2812');
    if (carlinville === undefined) {
      throw new Error('expected contest 2812 in snapshot');
    }
    reordered.set('2812', {
      ...carlinville,
      candidates: [...carlinville.candidates].reverse(),
    });
    expect(compareBallotContestSnapshots(evaluated.snapshot, reordered, true)).toBe('unchanged');

    // Incomplete fetch never erases prior evidence.
    expect(compareBallotContestSnapshots(evaluated.snapshot, new Map(), false)).toBe(
      'incomplete_fetch',
    );

    // Removed contest enters review_coverage.
    const missingContest = new Map(evaluated.snapshot);
    missingContest.delete('2824');
    expect(compareBallotContestSnapshots(evaluated.snapshot, missingContest, true)).toBe(
      'review_coverage',
    );

    // Removed candidate enters review_candidates (never treated as automatic withdrawal).
    const missingCandidate = new Map(evaluated.snapshot);
    missingCandidate.set('2812', {
      ...carlinville,
      candidates: carlinville.candidates.slice(1),
    });
    expect(compareBallotContestSnapshots(evaluated.snapshot, missingCandidate, true)).toBe(
      'review_candidates',
    );

    // Amended vote limit enters review_contest.
    const changedLimit = new Map(evaluated.snapshot);
    changedLimit.set('2812', {
      ...carlinville,
      voteFor: carlinville.voteFor - 1,
    });
    expect(compareBallotContestSnapshots(evaluated.snapshot, changedLimit, true)).toBe(
      'review_contest',
    );
  });

  it('rejects unexpected callbacks, date mismatches, non-office items, and hasCand conflicts', () => {
    expect(() => parseLiteralJsonp('evil({"a":1})')).toThrow(/unexpected JSONP callback/u);
    expect(normalizeElectionDay('04/06/2027')).toBe('2027-04-06');
    expect(
      classifyContestQualifierScope('Staunton CUSD #6 Board Member - 2 year unexpired term'),
    ).toBe('remainder');
    expect(classifyContestQualifierScope('North Mac CUSD #34 Board Member District 7 ')).toBe(
      'division',
    );
    expect(classifyContestQualifierScope('Carlinville CUSD #1 Board Member ')).toBe('regular');

    expect(() =>
      evaluateCountyBallotFeed({
        state: 'IL',
        jurisdictionKey: 'census:179055',
        expectedEid: 24,
        expectedElectionDay: '2027-04-07',
        election,
        ballot,
        crosswalk: MACOUPIN_CROSSWALK,
      }),
    ).toThrow(/election date mismatch/u);

    const nonOfficeBallot: CountyBallotFeed = {
      ...ballot,
      items: ballot.items.map((item, idx) => (idx === 0 ? { ...item, type: 'REF' } : item)),
    };
    expect(() =>
      evaluateCountyBallotFeed({
        state: 'IL',
        jurisdictionKey: 'census:179055',
        expectedEid: 24,
        expectedElectionDay: '2027-04-06',
        election,
        ballot: nonOfficeBallot,
        crosswalk: MACOUPIN_CROSSWALK,
      }),
    ).toThrow(/non-office ballot item/u);

    const conflictBallot: CountyBallotFeed = {
      ...ballot,
      items: ballot.items.map((item, idx) => (idx === 0 ? { ...item, subItems: [] } : item)),
    };
    expect(() =>
      evaluateCountyBallotFeed({
        state: 'IL',
        jurisdictionKey: 'census:179055',
        expectedEid: 24,
        expectedElectionDay: '2027-04-06',
        election,
        ballot: conflictBallot,
        crosswalk: MACOUPIN_CROSSWALK,
      }),
    ).toThrow(/hasCand conflict/u);
  });
});
