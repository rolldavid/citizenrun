import { describe, expect, it } from 'vitest';
import { office } from '../i18n/en/office.ts';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import { createI18n } from '../i18n/index.ts';
import type { OfficeWinLine, WinMoneyHolder, WinPath } from '../schemas/civic.ts';
import { officeWinLineFull, winLineNotKnown, winPathFull } from '../schemas/civic.fixtures.ts';
import { winLineText, winPathSentences } from './win-path.ts';

const t = englishT();
const LOCALE = 'en';
const ONE_SEAT = { seats: 1, seatsKnown: true, title: 'Fixture Office' };
const THREE_SEATS = { seats: 3, seatsKnown: true, title: 'Fixture Board' };
/** How an office whose number of seats is not known is sent: `seats` is 1 and says nothing (D-1111). */
const SEATS_NOT_KNOWN = { seats: 1, seatsKnown: false, title: 'Fixture Office' };

const RESULT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f90';
const SECOND_HOLDER_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f91';
const CANDIDATE_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f92';
const PROOF = {
  sourceUrl: 'https://example.test/fixture-win-proof',
  checkedAt: '2027-01-15T10:00:00.000Z',
};

type Part<K extends keyof WinPath> = WinPath[K];

function withResult(result: Partial<Part<'result'>>): WinPath {
  return { ...winPathFull, result: { ...winPathFull.result, ...result } };
}

function withVotes(votes: Partial<Part<'votes'>>): WinPath {
  return { ...winPathFull, votes: { ...winPathFull.votes, ...votes } };
}

function withMoney(money: Partial<Part<'money'>>): WinPath {
  return { ...winPathFull, money: { ...winPathFull.money, ...money } };
}

function withRecord(record: Partial<Part<'record'>>): WinPath {
  return { ...winPathFull, record: { ...winPathFull.record, ...record } };
}

function withBallot(ballot: Partial<Part<'ballot'>>): WinPath {
  return { ...winPathFull, ballot: { ...winPathFull.ballot, ...ballot } };
}

const GENERAL = winPathFull.result.general;
if (GENERAL === null) {
  throw new Error('The full win path fixture has a general result.');
}
const HOLDER = winPathFull.money.holders[0];
if (HOLDER?.kinds == null) {
  throw new Error('The full win path fixture has a holder with kinds.');
}
const KINDS = HOLDER.kinds;
const TOPIC = winPathFull.record.topics[0];
if (TOPIC === undefined) {
  throw new Error('The full win path fixture has a record topic.');
}
const LATEST_ROW = TOPIC.latest[0];
if (LATEST_ROW === undefined) {
  throw new Error('The full win path fixture has a latest record row.');
}

const LINE_MONEY = officeWinLineFull.money;
const LINE_RECORD = officeWinLineFull.record;
const LINE_LATEST = LINE_RECORD?.latest;
const BENCHMARK = winPathFull.money.benchmark;
if (LINE_MONEY === null || LINE_RECORD === null || LINE_LATEST == null || BENCHMARK === null) {
  throw new Error(
    'The full win line fixture has money, a record with its latest row and a benchmark.',
  );
}

/** W9's holder: the type breakdown's PAC entry in the stored vocabulary (corporate PACs). */
const W9_HOLDER: WinMoneyHolder = {
  ...HOLDER,
  kinds: { ...KINDS, committees: [{ fecKind: 'pac_corporation', cents: 40_000_000 }] },
};
const W9_MONEY: Part<'money'> = { ...winPathFull.money, holders: [W9_HOLDER] };

/** W2's result: the 2024 general, uncontested and certified. */
const W2_RESULT: Part<'result'> = {
  ...winPathFull.result,
  general: {
    ...GENERAL,
    contested: false,
    nobodyElseRan: true,
    marginVotes: null,
    marginPoints: null,
  },
  turnout: null,
};

/** W13's ballot with W18's additions: the run plan, one obligation and one candidate's links. */
const W18_BALLOT: Part<'ballot'> = {
  ...winPathFull.ballot,
  runPlanHref: '/office/fixture-office/run',
  obligations: [{ kind: 'pre-election report', dueOn: '2027-04-15', proof: PROOF }],
  support: [
    {
      personId: CANDIDATE_ID,
      name: 'Fixture Candidate',
      campaignUrl: 'https://example.test/fixture-campaign',
      donateUrl: 'https://example.test/fixture-donate',
      volunteerUrl: null,
      proof: PROOF,
    },
  ],
};

/** W15's line: unopposed 2024, 31.0% of adults, about 2,200 votes, filing by March 3 with a $50 fee. */
const W15_LINE: OfficeWinLine = {
  ...officeWinLineFull,
  money: null,
  record: null,
  notKnown: ['money', 'record'],
};

describe('winPathSentences result', () => {
  it('W1 won by votes and points with registered turnout', () => {
    expect(winPathSentences(winPathFull, ONE_SEAT, t, LOCALE).result).toEqual([
      'Won by 5,400 votes (10.4 points) in 2024.',
      '44.1% of registered voters cast a ballot in this race.',
    ]);
  });

  it('W2 ran unopposed', () => {
    expect(
      winPathSentences({ ...winPathFull, result: W2_RESULT }, ONE_SEAT, t, LOCALE).result,
    ).toEqual(['The winner ran unopposed in 2024.']);
  });

  it('W3 an uncertified result says unofficial in the sentence', () => {
    const path = withResult({ general: { ...GENERAL, certified: false } });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([
      'Won by 5,400 votes (10.4 points) in 2024, unofficial.',
      '44.1% of registered voters cast a ballot in this race.',
    ]);
  });

  it('W4 the closest seat of a three-seat race', () => {
    const path = withResult({
      general: {
        ...GENERAL,
        electionDate: '2025-11-04',
        totalVotes: 9_800,
        marginVotes: 210,
        marginPoints: 2.1,
      },
      turnout: null,
    });
    expect(winPathSentences(path, THREE_SEATS, t, LOCALE).result).toEqual([
      'The closest seat was won by 210 votes (2.1 points) in 2025.',
    ]);
  });

  it('a race whose number of seats is not known is decided, never won by one person', () => {
    const said = (general: Partial<typeof GENERAL>): string | undefined => {
      const path = withResult({ general: { ...GENERAL, ...general }, turnout: null });
      return winPathSentences(path, SEATS_NOT_KNOWN, t, LOCALE).result[0];
    };
    expect(said({})).toBe('Decided by 5,400 votes (10.4 points) in 2024.');
    expect(said({ certified: false })).toBe(
      'Decided by 5,400 votes (10.4 points) in 2024, unofficial.',
    );
    expect(said({ marginPoints: null })).toBe('Decided by 5,400 votes in 2024.');
    expect(said({ marginPoints: null, certified: false })).toBe(
      'Decided by 5,400 votes in 2024, unofficial.',
    );
    const alone = { contested: false, nobodyElseRan: true };
    expect(said(alone)).toBe('The race was uncontested in 2024.');
    expect(said({ ...alone, certified: false })).toBe(
      'The race was uncontested in 2024, unofficial.',
    );
    expect(winPathSentences(winPathFull, SEATS_NOT_KNOWN, t, LOCALE).headline[0]).toBe(
      'Decided by 5,400 votes (10.4 points) in 2024.',
    );
  });

  it('says only that no other candidate was listed where votes went to names not listed', () => {
    const said = (over: Partial<typeof GENERAL>, seats: typeof ONE_SEAT): string | undefined => {
      const general = { ...GENERAL, contested: false, nobodyElseRan: false, ...over };
      return winPathSentences(withResult({ general, turnout: null }), seats, t, LOCALE).result[0];
    };
    for (const seats of [ONE_SEAT, THREE_SEATS, SEATS_NOT_KNOWN]) {
      expect(said({}, seats)).toBe('No other candidate was listed in 2024.');
      expect(said({ certified: false }, seats)).toBe(
        'No other candidate was listed in 2024, unofficial.',
      );
    }
    expect(said({ nobodyElseRan: true }, ONE_SEAT)).toBe('The winner ran unopposed in 2024.');
  });

  it('W5 a retention result kept the holder', () => {
    const path = withResult({
      general: null,
      retention: {
        resultId: RESULT_ID,
        electionDate: '2024-11-05',
        yesVotes: 61_200,
        noVotes: 28_800,
        yesPoints: 68,
        certified: true,
        retained: true,
        proof: PROOF,
      },
      turnout: null,
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([
      'Kept in office with 68.0% yes in 2024.',
    ]);
  });

  it('W6 no result is not known', () => {
    const path = withResult({ status: 'not_known', general: null, retention: null, turnout: null });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([
      'Last result not known yet.',
    ]);
  });

  // D-1049: the stored outcome under the state's cited threshold decides, never yes against no.
  it('a retention loss above 50% yes is not kept, unofficial when uncertified', () => {
    // Under a 60% rule, 56% yes is a loss.
    const path = withResult({
      general: null,
      retention: {
        resultId: RESULT_ID,
        electionDate: '2024-11-05',
        yesVotes: 56_000,
        noVotes: 44_000,
        yesPoints: 56,
        certified: false,
        retained: false,
        proof: PROOF,
      },
      turnout: null,
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([
      'Not kept in office: 56.0% yes in 2024, unofficial.',
    ]);
  });

  it('a tie under an at_least 50% rule is kept', () => {
    const path = withResult({
      general: null,
      retention: {
        resultId: RESULT_ID,
        electionDate: '2024-11-05',
        yesVotes: 40_000,
        noVotes: 40_000,
        yesPoints: 50,
        certified: true,
        retained: true,
        proof: PROOF,
      },
      turnout: null,
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([
      'Kept in office with 50.0% yes in 2024.',
    ]);
  });

  it('a retention result with no stored outcome says the yes share only', () => {
    const path = withResult({
      general: null,
      retention: {
        resultId: RESULT_ID,
        electionDate: '2024-11-05',
        yesVotes: 61_200,
        noVotes: 28_800,
        yesPoints: 68,
        certified: true,
        retained: null,
        proof: PROOF,
      },
      turnout: null,
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([
      '68.0% yes in the 2024 retention election.',
    ]);
  });

  it('a margin with no points, adults turnout and a conflict', () => {
    const path = withResult({
      general: { ...GENERAL, marginPoints: null, marginVotes: 1 },
      turnout: {
        ballots: 3_720,
        base: 12_000,
        baseKind: 'adults',
        rateBp: 3_100,
        baseProof: PROOF,
      },
      conflict: true,
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).result).toEqual([
      'Won by 1 vote in 2024.',
      'Votes in this race equalled 31.0% of adults living in the district.',
      'Two official sources disagree on this result. Both are shown below.',
    ]);
  });

  it('a not_shown result gives nothing', () => {
    expect(
      winPathSentences(withResult({ status: 'not_shown' }), ONE_SEAT, t, LOCALE).result,
    ).toEqual([]);
  });
});

describe('winPathSentences votes', () => {
  it('W7 an estimate with its range and Ease', () => {
    expect(winPathSentences(winPathFull, ONE_SEAT, t, LOCALE).votes).toEqual([
      'About 2,200 votes should win it next time (1,100 to 3,300).',
      'Ease 77 of 100 (low confidence).',
    ]);
  });

  it('W8 votes from results, Ease high, a primary that decides and a term-limited holder', () => {
    const path = withVotes({
      votesToWin: 4_523,
      votesLow: null,
      votesHigh: null,
      estimated: false,
      basis: 'results',
      ease: 46,
      easeConfidence: 'high',
      decidedIn: 'primary',
      openSeat: 'term_limited',
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).votes).toEqual([
      'About 4,523 votes should win it next time, based on the last result.',
      'Ease 46 of 100 (high confidence).',
      'The primary decides this one.',
      'By our count, the incumbent has served as many terms in a row as the law allows.',
    ]);
  });

  it('an estimate with no range, medium Ease and the other open seats', () => {
    const vacant = withVotes({
      votesLow: null,
      ease: 50,
      easeConfidence: 'medium',
      openSeat: 'vacant',
    });
    expect(winPathSentences(vacant, ONE_SEAT, t, LOCALE).votes).toEqual([
      'About 2,200 votes should win it next time.',
      'Ease 50 of 100 (medium confidence).',
      'The seat is vacant.',
    ]);
    const notRunning = withVotes({ ease: null, openSeat: 'not_running' });
    expect(winPathSentences(notRunning, ONE_SEAT, t, LOCALE).votes).toEqual([
      'About 2,200 votes should win it next time (1,100 to 3,300).',
      'The incumbent is not on the list of candidates for the next vote.',
    ]);
  });

  it('votes to win not known', () => {
    const path = withVotes({ status: 'not_known', votesToWin: null });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).votes).toEqual([
      'Votes to win not known yet.',
    ]);
  });
});

describe('winPathSentences money', () => {
  it('W9 a holder by kind against the benchmark, own money 0 left out', () => {
    expect(
      winPathSentences({ ...winPathFull, money: W9_MONEY }, ONE_SEAT, t, LOCALE).money,
    ).toEqual([
      'Fixture Holder raised $1,520,000 for the 2025-26 race.',
      '$310,000 came from donors who gave $200 or less.',
      '$700,000 came from individuals who gave more than $200.',
      '$400,000 came from committees (corporate PACs).',
      '$10,000 came from party committees.',
      'Outside groups reported spending $125,000 to support Fixture Holder.',
      'Winners of this office usually raise about $980,000 (median of 41 winners, 2023-24 and 2021-22).',
      'They usually spend about $910,000 (median of 38 winners).',
    ]);
  });

  it('W10 too few winners for a benchmark', () => {
    const path = withMoney({
      ...W9_MONEY,
      benchmark: {
        medianReceiptsCents: null,
        medianSpentCents: null,
        spentSample: null,
        sample: 3,
        cycles: [2024, 2022],
        groupLevel: 'national',
        checkedAt: '2027-01-15T10:00:00.000Z',
      },
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).money.at(-1)).toBe(
      "Too few winners' reports to say what winning usually costs (3 found).",
    );
  });

  it('W11 money switched off gives nothing', () => {
    expect(winPathSentences(withMoney({ status: 'not_shown' }), ONE_SEAT, t, LOCALE).money).toEqual(
      [],
    );
  });

  it('W17 the largest industries and the classified share', () => {
    const path = withMoney({
      holders: [
        {
          ...W9_HOLDER,
          kinds: {
            ...KINDS,
            industries: {
              top: [
                { code: 'naics-52', kind: 'industry', name: null, shareBp: 2_400 },
                { code: 'ig-fixture', kind: 'interest_group', name: null, shareBp: 1_100 },
              ],
              classifiedShareBp: 7_200,
              proof: PROOF,
            },
          },
        },
      ],
    });
    const names = new Map([
      ['naics-52', 'Fixture industry A'],
      ['ig-fixture', 'Fixture group B'],
    ]);
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE, names).money).toContain(
      'Largest sources by industry or group: Fixture industry A 24.0% and Fixture group B 11.0% (72.0% of itemised money classified).',
    );
    expect(
      winPathSentences(path, ONE_SEAT, t, LOCALE).money.some((line) =>
        line.startsWith('Largest sources'),
      ),
    ).toBe(false);
    // The answer's own names need no list beside them.
    const named = JSON.parse(
      JSON.stringify(path).replace('"industry","name":null', '"industry","name":"Fixture trade"'),
    ) as typeof path;
    expect(winPathSentences(named, ONE_SEAT, t, LOCALE).money).toContain(
      'Largest sources by industry or group: Fixture trade 24.0% (72.0% of itemised money classified).',
    );
  });

  it('own money with loans, every outside channel on its own and cash on hand', () => {
    const path = withMoney({
      holders: [
        {
          ...HOLDER,
          kinds: {
            ...KINDS,
            smallDonorsCents: null,
            itemisedIndividualsCents: 0,
            committees: [
              { fecKind: 'party', cents: 1_000_000 },
              { fecKind: 'leadership_pac', cents: 300_000 },
              { fecKind: 'fixture_unknown', cents: 200_000 },
            ],
            candidateContributionsCents: 500_000,
            candidateLoansCents: 2_000_000,
            outside: [
              { channel: 'ec', cents: 90_000 },
              { channel: 'ie_oppose', cents: 4_000_000 },
              { channel: 'comm_cost_support', cents: 70_000 },
              { channel: 'ie_support', cents: 10_000_000 },
              { channel: 'comm_cost_oppose', cents: 0 },
            ],
          },
          cashOnHandCents: 12_345_678,
          cashAsOf: '2026-09-30',
        },
      ],
      benchmark: null,
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).money).toEqual([
      'Fixture Holder raised $1,520,000 for the 2025-26 race.',
      '$5,000 came from committees (leadership PACs and other committees).',
      '$10,000 came from party committees.',
      'Fixture Holder put in $25,000 of their own money ($20,000 as loans).',
      'Outside groups reported spending $100,000 to support Fixture Holder.',
      'Outside groups reported spending $40,000 to oppose Fixture Holder.',
      'Outside groups reported spending $700 to support Fixture Holder.',
      'Outside groups reported spending $900 on ads that name Fixture Holder.',
      'Fixture Holder had $123,457 on hand on September 30, 2026.',
    ]);
  });

  it('own money with no loans, and one sentence set per holder in holders order', () => {
    const second: WinMoneyHolder = {
      ...HOLDER,
      personId: SECOND_HOLDER_ID,
      name: 'Second Fixture Holder',
      kinds: {
        ...KINDS,
        totalReceiptsCents: 80_000_000,
        smallDonorsCents: null,
        itemisedIndividualsCents: null,
        committees: [],
        partyCents: null,
        candidateContributionsCents: 1_500_000,
        candidateLoansCents: null,
        outside: [],
      },
    };
    const path = withMoney({ holders: [W9_HOLDER, second], benchmark: null });
    const money = winPathSentences(path, ONE_SEAT, t, LOCALE).money;
    expect(money[0]).toBe('Fixture Holder raised $1,520,000 for the 2025-26 race.');
    expect(money.slice(-2)).toEqual([
      'Second Fixture Holder raised $800,000 for the 2025-26 race.',
      'Second Fixture Holder put in $15,000 of their own money.',
    ]);
  });

  it('money not known', () => {
    const path = withMoney({ status: 'not_known', holders: [], benchmark: null });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).money).toEqual(['Money not known yet.']);
  });
});

describe('winPathSentences record', () => {
  it('W12 a listed body: the count and the latest vote', () => {
    expect(winPathSentences(winPathFull, ONE_SEAT, t, LOCALE).record).toEqual([
      'Fixture Holder has 7 recorded votes on Housing costs.',
      'Voted yes on H.R. 1834, "A bill", on January 8, 2026.',
    ]);
  });

  it('a sponsored bill, executive and local rows, and own words quoted verbatim', () => {
    const path = withRecord({
      topics: [
        {
          ...TOPIC,
          listedCount: 1,
          latest: [
            {
              ...LATEST_ROW,
              kind: 'sponsored',
              option: null,
              identifier: 'S. 12',
              title: 'B bill',
            },
            {
              ...LATEST_ROW,
              kind: 'executive',
              option: null,
              identifier: 'EO 4',
              title: 'C order',
            },
            { ...LATEST_ROW, kind: 'local_vote', option: 'not_voting', identifier: 'Item 7' },
            { ...LATEST_ROW, kind: 'vote', option: null, identifier: 'H.R. 9' },
          ],
          ownWords: {
            quote: '  Rents are  too high.',
            sourceUrl: 'https://example.test/fixture-quote',
            sourceDomain: 'example.test',
            pageDate: '2026-02-01',
          },
        },
      ],
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).record).toEqual([
      'Fixture Holder has 1 recorded vote on Housing costs.',
      'Sponsored S. 12, "B bill", on January 8, 2026.',
      'Sponsored EO 4, "C order", on January 8, 2026.',
      'Voted not voting on Item 7, "A bill", on January 8, 2026.',
      'Has said: "  Rents are  too high." (example.test, February 1, 2026).',
    ]);
  });

  it('record not known, and not shown', () => {
    expect(
      winPathSentences(withRecord({ status: 'not_known', topics: [] }), ONE_SEAT, t, LOCALE).record,
    ).toEqual(['Record not known yet.']);
    expect(
      winPathSentences(withRecord({ status: 'not_shown', topics: [] }), ONE_SEAT, t, LOCALE).record,
    ).toEqual([]);
  });
});

describe('winPathSentences ballot', () => {
  it('W13 the deadline with its closing time, the fee and the signatures', () => {
    expect(winPathSentences(winPathFull, ONE_SEAT, t, LOCALE).ballot).toEqual([
      'File by 12:00 noon Eastern on March 3, 2027.',
      'The filing fee is $50.',
      'You need 50 signatures.',
    ]);
  });

  it('W14 no filing fee alone', () => {
    const path = withBallot({ feeCents: 0, signatures: null, deadline: null });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).ballot).toEqual(['There is no filing fee.']);
  });

  it('W18 the run plan, an obligation after filing and a candidate links', () => {
    expect(
      winPathSentences({ ...winPathFull, ballot: W18_BALLOT }, ONE_SEAT, t, LOCALE).ballot,
    ).toEqual([
      'File by 12:00 noon Eastern on March 3, 2027.',
      'The filing fee is $50.',
      'You need 50 signatures.',
      'Every step, form and deadline is in the run plan.',
      'After filing: pre-election report, due April 15, 2027.',
      'Fixture Candidate publishes campaign links: campaign site and donations.',
    ]);
  });

  it('a date-only deadline, one signature, a fee in cents, a conflict and an undated obligation', () => {
    const path = withBallot({
      deadline: { date: '2027-03-03', time: null, timezone: null },
      feeCents: 3_750,
      signatures: 1,
      conflict: true,
      obligations: [{ kind: 'year-end report', dueOn: null, proof: PROOF }],
      support: [
        {
          personId: CANDIDATE_ID,
          name: 'Fixture Candidate',
          campaignUrl: 'https://example.test/fixture-campaign',
          donateUrl: 'https://example.test/fixture-donate',
          volunteerUrl: 'https://example.test/fixture-volunteer',
          proof: PROOF,
        },
      ],
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).ballot).toEqual([
      'File by March 3, 2027.',
      'The filing fee is $37.50.',
      'You need 1 signature.',
      'Two sources give different deadlines. Check both.',
      'After filing: year-end report.',
      'Fixture Candidate publishes campaign links: campaign site, donations, and volunteering.',
    ]);
  });

  it('filing details not known', () => {
    const path = withBallot({
      status: 'not_known',
      deadline: null,
      feeCents: null,
      signatures: null,
    });
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).ballot).toEqual([
      'Filing details not known yet.',
    ]);
  });
});

describe('winPathSentences headline', () => {
  const W19: WinPath = { ...winPathFull, result: W2_RESULT, money: W9_MONEY };

  it('W19 the result, the money with its largest kind, the record and the deadline', () => {
    expect(winPathSentences(W19, ONE_SEAT, t, LOCALE).headline).toEqual([
      'The winner ran unopposed in 2024.',
      'Fixture Holder raised $1,520,000 for the 2025-26 race, the largest share from individuals who gave more than $200; winners here usually raise about $980,000.',
      'On Housing costs, Fixture Holder has 7 recorded votes, most recently yes on H.R. 1834.',
      'File by 12:00 noon Eastern on March 3, 2027.',
    ]);
  });

  it('W20 the headline leaves out a not_shown or not_known part', () => {
    const path: WinPath = {
      ...W19,
      money: { ...W19.money, status: 'not_shown' },
      record: { ...W19.record, status: 'not_known', topics: [] },
    };
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).headline).toEqual([
      'The winner ran unopposed in 2024.',
      'File by 12:00 noon Eastern on March 3, 2027.',
    ]);
    const nothing: WinPath = {
      ...path,
      result: { ...path.result, status: 'not_known', general: null },
      ballot: { ...path.ballot, status: 'not_shown' },
    };
    expect(winPathSentences(nothing, ONE_SEAT, t, LOCALE).headline).toEqual([]);
  });

  it('money with no benchmark, a sponsored latest row and no latest row', () => {
    const sponsored: WinPath = {
      ...W19,
      money: { ...W19.money, benchmark: null },
      record: {
        ...W19.record,
        topics: [
          {
            ...TOPIC,
            listedCount: 1,
            latest: [{ ...LATEST_ROW, kind: 'sponsored', option: null }],
          },
        ],
      },
    };
    expect(winPathSentences(sponsored, ONE_SEAT, t, LOCALE).headline.slice(1, 3)).toEqual([
      'Fixture Holder raised $1,520,000 for the 2025-26 race, the largest share from individuals who gave more than $200.',
      'On Housing costs, Fixture Holder has 1 recorded vote and sponsored H.R. 1834.',
    ]);
    const noRow: WinPath = {
      ...W19,
      record: { ...W19.record, topics: [{ ...TOPIC, latest: [] }] },
    };
    expect(winPathSentences(noRow, ONE_SEAT, t, LOCALE).headline[2]).toBe(
      'Fixture Holder has 7 recorded votes on Housing costs.',
    );
  });

  it('the largest kind counts inside money only, and own money can lead', () => {
    const path: WinPath = {
      ...W19,
      money: {
        ...W19.money,
        holders: [
          {
            ...W9_HOLDER,
            kinds: {
              ...KINDS,
              candidateContributionsCents: 50_000_000,
              candidateLoansCents: 40_000_000,
              outside: [{ channel: 'ie_support', cents: 500_000_000 }],
            },
          },
        ],
      },
    };
    expect(winPathSentences(path, ONE_SEAT, t, LOCALE).headline[1]).toBe(
      'Fixture Holder raised $1,520,000 for the 2025-26 race, the largest share from their own money; winners here usually raise about $980,000.',
    );
  });
});

describe('winLineText', () => {
  it('W15 the line of an unopposed office', () => {
    expect(winLineText(W15_LINE, 1, t, LOCALE)).toBe(
      'Unopposed in 2024 · 31.0% turnout · About 2,200 votes to win · File by March 3, 2027 · $50 fee',
    );
  });

  it('says no more than that nobody else was listed where the answer does not bear out more', () => {
    const said = (verdict: object): string | null => {
      const result = { kind: 'unopposed' as const, year: 2024, certified: true, ...verdict };
      return winLineText({ ...winLineNotKnown, result } as OfficeWinLine, 1, t, LOCALE);
    };
    expect(said({ nobodyElseRan: true })).toBe('Unopposed in 2024');
    expect(said({ nobodyElseRan: false })).toBe('Nobody else listed in 2024');
    // From before the verdict was sent.
    expect(said({})).toBe('Nobody else listed in 2024');
  });

  it('W16 every part null gives null', () => {
    expect(winLineText(winLineNotKnown, 1, t, LOCALE)).toBeNull();
  });

  it('the line of a race whose number of seats is not known', () => {
    const result = {
      kind: 'margin' as const,
      year: 2024,
      marginVotes: 5_400,
      marginPoints: 10.4,
      seats: null,
      certified: true,
    };
    expect(winLineText({ ...winLineNotKnown, result }, 1, t, LOCALE)).toBe(
      'Decided by 5,400 votes in 2024',
    );
  });

  it('W21 card line with money and record', () => {
    expect(winLineText(officeWinLineFull, 1, t, LOCALE)).toBe(
      'Unopposed in 2024 · 31.0% turnout · About 2,200 votes to win · Fixture Holder raised $1,520,000 (winners: about $980,000) · Voted yes on H.R. 1834 (Housing costs) · File by March 3, 2027 · $50 fee',
    );
  });

  it('a margin, a retention, votes from results and the other money, record and ballot forms', () => {
    const line: OfficeWinLine = {
      ...officeWinLineFull,
      result: {
        kind: 'margin',
        year: 2024,
        marginVotes: 5_400,
        marginPoints: 10.4,
        seats: 1,
        certified: true,
      },
      turnout: null,
      votes: { votesToWin: 4_523, estimated: false },
      money: { ...LINE_MONEY, benchmarkCents: null },
      record: {
        ...LINE_RECORD,
        latest: { ...LINE_LATEST, kind: 'sponsored', option: null },
      },
      ballot: { deadline: null, feeCents: 0, signatures: 1 },
    };
    expect(winLineText(line, 1, t, LOCALE)).toBe(
      'Won by 5,400 votes in 2024 · 4,523 votes to win · Fixture Holder raised $1,520,000 · Sponsored H.R. 1834 (Housing costs) · No filing fee · 1 signature',
    );
    const kept: OfficeWinLine = {
      ...winLineNotKnown,
      result: { kind: 'retained', year: 2024, yesPoints: 68, certified: true },
      record: { ...LINE_RECORD, listedCount: 1, latest: null },
      ballot: { deadline: null, feeCents: null, signatures: 1_200 },
    };
    expect(winLineText(kept, 1, t, LOCALE)).toBe(
      'Kept with 68.0% yes in 2024 · 1 vote on Housing costs · 1,200 signatures',
    );
    const notKept: OfficeWinLine = {
      ...winLineNotKnown,
      result: { kind: 'not_retained', year: 2022, yesPoints: 41.5, certified: true },
    };
    expect(winLineText(notKept, 1, t, LOCALE)).toBe('Not kept in 2022');
    // D-1049: with no stored outcome, the yes share and nothing about the outcome.
    const share: OfficeWinLine = {
      ...winLineNotKnown,
      result: { kind: 'retention', year: 2024, yesPoints: 56, certified: true },
    };
    expect(winLineText(share, 1, t, LOCALE)).toBe('56.0% yes in the 2024 retention');
  });

  it('the separator is a middle dot between spaces', () => {
    expect(t('office:winPath.line.separator')).toBe(' · ');
  });
});

describe('the win path keys', () => {
  function winPathValues(): string[] {
    const values: string[] = [];
    const visit = (value: unknown): void => {
      if (typeof value === 'string') {
        values.push(value);
      } else if (typeof value === 'object' && value !== null) {
        Object.values(value).forEach(visit);
      }
    };
    visit(office.winPath);
    return values;
  }

  it('no win path value tells the reader how to vote', () => {
    const banned = /vote for|vote against|you should|support them|\bbest\b|\bworst\b/i;
    for (const value of winPathValues()) {
      expect(value).not.toMatch(banned);
    }
  });

  it('every key used exists in the catalog', () => {
    const used = new Set<string>();
    const recording: TFunction = (key, vars) => {
      used.add(key);
      return t(key, vars);
    };
    const i18n = createI18n();
    const paths: WinPath[] = [
      winPathFull,
      { ...winPathFull, result: W2_RESULT, money: W9_MONEY, ballot: W18_BALLOT },
      withResult({ general: { ...GENERAL, certified: false } }),
      withResult({
        general: { ...GENERAL, contested: false, nobodyElseRan: true, certified: false },
        conflict: true,
      }),
      ...[true, false].map((certified) =>
        withResult({ general: { ...GENERAL, contested: false, nobodyElseRan: false, certified } }),
      ),
      withResult({ general: { ...GENERAL, marginPoints: null } }),
      withResult({ general: { ...GENERAL, marginPoints: null, certified: false } }),
      withResult({
        turnout: { ballots: 1, base: 2, baseKind: 'adults', rateBp: 5_000, baseProof: PROOF },
      }),
      withResult({ status: 'not_known' }),
      withVotes({ status: 'not_known' }),
      withVotes({
        estimated: false,
        easeConfidence: 'high',
        decidedIn: 'primary',
        openSeat: 'vacant',
      }),
      withVotes({ votesLow: null, easeConfidence: 'medium', openSeat: 'term_limited' }),
      withVotes({ openSeat: 'not_running' }),
      withMoney({ status: 'not_known' }),
      withMoney({
        holders: [{ ...HOLDER, kinds: { ...KINDS, candidateContributionsCents: 100 } }],
      }),
      // Each inside kind leads the headline once.
      ...[
        { smallDonorsCents: 100_000_000 },
        { committees: [{ fecKind: 'pac_other', cents: 100_000_000 }] },
        { partyCents: 100_000_000 },
        { candidateLoansCents: 100_000_000 },
      ].map((lead) => withMoney({ holders: [{ ...HOLDER, kinds: { ...KINDS, ...lead } }] })),
      withMoney({
        holders: [
          {
            ...HOLDER,
            kinds: {
              ...KINDS,
              committees: [
                'party',
                'pac_corporation',
                'pac_labor',
                'pac_membership',
                'pac_trade',
                'pac_cooperative',
                'pac_corporation_without_stock',
                'pac_other',
                'leadership_pac',
                'candidate_committee',
                'other_committee',
              ].map((fecKind) => ({ fecKind, cents: 100 })),
              candidateContributionsCents: 100,
              candidateLoansCents: 100,
              outside: [
                { channel: 'ie_oppose', cents: 100 },
                { channel: 'ec', cents: 100 },
              ],
              industries: {
                top: [{ code: 'naics-52', kind: 'industry', name: null, shareBp: 100 }],
                classifiedShareBp: 100,
                proof: PROOF,
              },
            },
            cashOnHandCents: 100,
            cashAsOf: '2026-09-30',
          },
        ],
        benchmark: { ...BENCHMARK, medianReceiptsCents: null },
      }),
      withRecord({ status: 'not_known' }),
      withRecord({
        topics: [
          {
            ...TOPIC,
            latest: [
              ...(
                ['yes', 'no', 'present', 'abstain', 'absent', 'excused', 'not_voting'] as const
              ).map((option) => ({ ...LATEST_ROW, option })),
              { ...LATEST_ROW, kind: 'sponsored', option: null },
            ],
            ownWords: {
              quote: 'Fixture quote.',
              sourceUrl: 'https://example.test/fixture-quote',
              sourceDomain: 'example.test',
              pageDate: '2026-02-01',
            },
          },
        ],
      }),
      withRecord({
        topics: [{ ...TOPIC, latest: [{ ...LATEST_ROW, kind: 'sponsored', option: null }] }],
      }),
      withBallot({ status: 'not_known' }),
      withBallot({
        deadline: { date: '2027-03-03', time: null, timezone: null },
        feeCents: 0,
        conflict: true,
        obligations: [{ kind: 'report', dueOn: null, proof: PROOF }],
        support: [
          {
            personId: CANDIDATE_ID,
            name: 'Fixture Candidate',
            campaignUrl: null,
            donateUrl: null,
            volunteerUrl: 'https://example.test/fixture-volunteer',
            proof: PROOF,
          },
        ],
      }),
    ];
    for (const path of paths) {
      winPathSentences(path, ONE_SEAT, recording, LOCALE, new Map([['naics-52', 'Fixture']]));
      winPathSentences(path, THREE_SEATS, recording, LOCALE);
      winPathSentences(path, SEATS_NOT_KNOWN, recording, LOCALE);
    }
    winPathSentences(
      withResult({
        general: null,
        retention: {
          resultId: RESULT_ID,
          electionDate: '2024-11-05',
          yesVotes: 1,
          noVotes: 2,
          yesPoints: 33.3,
          certified: true,
          retained: false,
          proof: PROOF,
        },
      }),
      ONE_SEAT,
      recording,
      LOCALE,
    );
    for (const certified of [true, false]) {
      for (const retained of [true, false, null]) {
        winPathSentences(
          withResult({
            general: null,
            retention: {
              resultId: RESULT_ID,
              electionDate: '2024-11-05',
              yesVotes: 2,
              noVotes: 2,
              yesPoints: 50,
              certified,
              retained,
              proof: PROOF,
            },
          }),
          ONE_SEAT,
          recording,
          LOCALE,
        );
      }
    }
    winPathSentences(
      withResult({ general: { ...GENERAL, certified: false } }),
      THREE_SEATS,
      recording,
      LOCALE,
    );
    const lines: OfficeWinLine[] = [
      officeWinLineFull,
      {
        ...officeWinLineFull,
        result: {
          kind: 'margin',
          year: 2024,
          marginVotes: 2,
          marginPoints: null,
          seats: 1,
          certified: true,
        },
        votes: { votesToWin: 10, estimated: false },
        money: { ...LINE_MONEY, benchmarkCents: null },
        record: { ...LINE_RECORD, latest: null },
        ballot: { deadline: null, feeCents: 0, signatures: 2 },
      },
      {
        ...officeWinLineFull,
        result: { kind: 'retained', year: 2024, yesPoints: 60, certified: true },
        record: {
          ...LINE_RECORD,
          latest: { ...LINE_LATEST, kind: 'sponsored', option: null },
        },
      },
      {
        ...winLineNotKnown,
        result: { kind: 'not_retained', year: 2024, yesPoints: 40, certified: true },
      },
      {
        ...winLineNotKnown,
        result: {
          kind: 'margin',
          year: 2024,
          marginVotes: 2,
          marginPoints: null,
          seats: null,
          certified: true,
        },
      },
      {
        ...winLineNotKnown,
        result: { kind: 'retention', year: 2024, yesPoints: 56, certified: true },
      },
      {
        ...winLineNotKnown,
        result: { kind: 'unopposed', year: 2024, nobodyElseRan: false, certified: true },
      },
    ];
    for (const line of lines) {
      winLineText(line, 1, recording, LOCALE);
    }

    for (const key of used) {
      expect(i18n.exists(key) || i18n.exists(key, { count: 2 }), key).toBe(true);
    }
    // Every win path key of the catalog is one the function can return.
    const defined = new Set<string>();
    const visit = (value: unknown, prefix: string): void => {
      if (typeof value === 'string') {
        defined.add(`office:${prefix.replace(/_(?:one|other)$/, '')}`);
      } else if (typeof value === 'object' && value !== null) {
        for (const [key, child] of Object.entries(value)) {
          visit(child, `${prefix}.${key}`);
        }
      }
    };
    visit(office.winPath, 'winPath');
    for (const key of defined) {
      expect(used.has(key), key).toBe(true);
    }
  });
});
