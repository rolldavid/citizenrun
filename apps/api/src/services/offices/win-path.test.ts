import { NOT_KNOWN_TRACK_RECORD } from '@citizenrun/shared';
import type {
  CandidacyView,
  FinanceReportView,
  OfficeLastResult,
  PersonSummary,
  WinMoneyPart,
  WinRecordPart,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  ballotPart,
  buildWinPath,
  headlineTrackOf,
  newerRetentionOf,
  resultPart,
  turnoutRateBp,
  votesPart,
  yesPointsOf,
} from './win-path.ts';
import type { WinPathDetail, WinPathRow, WinPathSummary } from './win-path.ts';

// Hand-built fixture rows of the fixture state ZZ; the expected values are worked by hand from the
// contract's worked examples (W1 to W8, W13, W14, W18).
const ELECTION_ID = '00000000-0000-7000-8000-000000000011';
const RESULT_ID = '00000000-0000-7000-8000-000000000012';
const RETENTION_ID = '00000000-0000-7000-8000-000000000013';
const CHECKED = '2027-01-15T10:00:00.000Z';
const WEBSITE = 'https://example.test/fixture-county';

const ROW: WinPathRow = {
  electionCandidates: [],
  lastResultElectionDate: null,
  lastResultTurnoutCheckedAt: null,
  lastResultConflict: false,
  retentionResultId: null,
  retentionElectionDate: null,
  retentionYesVotes: null,
  retentionNoVotes: null,
  retentionTotalVotes: null,
  retentionCertified: null,
  retentionRetained: null,
  retentionSourceUrl: null,
  retentionCheckedAt: null,
  retentionTurnoutBasis: null,
  retentionTurnoutDenominator: null,
  retentionTurnoutSourceUrl: null,
  retentionTurnoutConflict: null,
  retentionTurnoutCheckedAt: null,
};

function summary(overrides: Partial<WinPathSummary> = {}): WinPathSummary {
  return {
    slug: 'fixture-county-commission',
    state: 'ZZ',
    officeTypeId: 'county-commission',
    jurisdiction: {
      id: '00000000-0000-7000-8000-000000000014',
      name: 'Fixture County',
      kind: 'county',
      state: 'ZZ',
      website: WEBSITE,
      timezone: 'America/New_York',
    },
    lastResult: null,
    votesToWin: null,
    votesLow: null,
    votesHigh: null,
    votesEstimated: null,
    ease: null,
    easeConfidence: null,
    openSeat: null,
    nextElection: null,
    filingDeadline: null,
    filingStatus: 'no_election',
    fieldMeta: {},
    ...overrides,
  };
}

function detail(overrides: Partial<WinPathDetail> = {}): WinPathDetail {
  return {
    votesBasis: null,
    decidedIn: null,
    easeInputs: null,
    nextElectionDetail: null,
    financeReports: [],
    candidates: [],
    ...overrides,
  };
}

/** W1: a 2024 general won by 5,400 of 52,000 votes, 118,000 registered. */
function general(overrides: Partial<OfficeLastResult> = {}): OfficeLastResult {
  return {
    resultId: RESULT_ID,
    electionDate: '2024-11-05',
    totalVotes: 52000,
    winnerVotes: 28700,
    marginVotes: 5400,
    marginPoints: 10.4,
    contested: true,
    nobodyElseRan: false,
    certified: true,
    sourceUrl: 'https://example.test/fixture-results',
    checkedAt: CHECKED,
    turnoutRate: 44.1,
    turnoutBasis: 'registered',
    turnoutDenominator: 118000,
    turnoutAsOf: '2024-10-15',
    turnoutPopulationYear: null,
    turnoutSourceUrl: 'https://example.test/fixture-registration',
    turnoutConflict: null,
    ...overrides,
  };
}

const NEXT = {
  id: ELECTION_ID,
  electionDate: '2027-11-02',
  kind: 'general' as const,
  party: null,
};

/** The next election's row with its headline track's fee, signatures and where to file. */
function withTrack(track: {
  fee: number | null;
  signatures: number | null;
  whereToFile?: string | null;
}): WinPathRow {
  return {
    ...ROW,
    electionCandidates: [
      {
        id: ELECTION_ID,
        election_date: '2027-11-02',
        kind: 'general',
        party: null,
        filing_opens: null,
        filing_deadline: '2027-03-03',
        filing_deadline_time: '12:00',
        deadline_conflict: null,
        window_tracks: null,
        proof: null,
        headline_opens_on: null,
        headline_opening_not_set: null,
        headline_fee_cents: track.fee,
        headline_signatures: track.signatures,
        headline_where_to_file: track.whereToFile ?? null,
      },
    ],
  };
}

const DEADLINE_META = {
  sourceUrl: 'https://example.test/fixture-calendar',
  quote: 'Fixture quote.',
  confidence: 'high' as const,
  checkedAt: CHECKED,
  ruleCitation: null,
  asOf: '2027-01-15',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

/** W13: the deadline 2027-03-03 at 12:00 New York time. */
const W13_SUMMARY = summary({
  nextElection: NEXT,
  filingDeadline: { date: '2027-03-03', time: '12:00', timezone: 'America/New_York' },
  filingStatus: 'open',
  fieldMeta: { filingDeadline: DEADLINE_META },
});

function person(id: string, name: string): PersonSummary {
  return {
    id,
    slug: name.toLowerCase().replaceAll(' ', '-'),
    name,
    party: null,
    partyLabel: {
      kind: 'unknown',
      key: null,
      name: null,
      lines: [],
      sourceUrl: null,
      asOf: null,
      stale: false,
      conflict: false,
    },
    photo: null,
    photoCredit: null,
    claimed: false,
    rosterOnly: false,
    retiredAt: null,
    viewer: { following: false },
  };
}

function candidacy(
  who: PersonSummary,
  links: Array<{ kind: 'website' | 'donate' | 'volunteer'; url: string }>,
  electionId: string = ELECTION_ID,
): WinPathDetail['candidates'][number] {
  const view: CandidacyView = {
    id: `${who.id.slice(0, -1)}9`,
    person: who,
    office: {
      id: '00000000-0000-7000-8000-000000000015',
      slug: 'fixture-county-commission',
      title: 'Commissioner',
      state: 'ZZ',
      jurisdictionName: 'Fixture County',
      retiredAt: null,
    },
    electionId,
    electionDate: '2027-11-02',
    electionKind: 'general',
    electionParty: null,
    party: null,
    partyLabel: who.partyLabel,
    status: 'filed',
    statusHistory: [],
    filedOn: '2027-02-01',
    sourceUrl: 'https://example.test/fixture-filings',
    campaignLinks: links.map((link) => ({
      kind: link.kind,
      url: link.url,
      sourceKind: 'state_list',
      sourceUrl: 'https://example.test/fixture-candidate-list',
      reachable: true,
      checkedAt: CHECKED,
    })),
  };
  return {
    ...view,
    recordPointer: null,
    fundingPointer: null,
    positions: null,
    trackRecord: NOT_KNOWN_TRACK_RECORD,
  };
}

const REPORT: FinanceReportView = {
  name: 'pre-election report',
  dueOn: '2027-04-15',
  periodStart: null,
  periodEnd: null,
  filedWith: 'state_agency',
  agencyName: 'Fixture Ethics Commission',
  citation: 'Fixture Code 1-2-3',
  sourceUrl: 'https://example.test/fixture-statute',
  quote: null,
  calendarSourceUrl: null,
  calendarAgrees: null,
  checkedAt: CHECKED,
  confidence: 'medium',
};

describe('the shared arithmetic', () => {
  it('turnout is 10000 x ballots / base, rounded half away from zero', () => {
    expect(turnoutRateBp(52000, 118000)).toBe(4407);
    expect(turnoutRateBp(3720, 12000)).toBe(3100);
    // 1 of 8 is 1250 exactly; 1 of 16 is 625 exactly; 1 of 3 is 3333.33.
    expect(turnoutRateBp(1, 3)).toBe(3333);
    expect(turnoutRateBp(1, 16)).toBe(625);
  });

  it('turnout is null when either count is not known or 0', () => {
    expect(turnoutRateBp(0, 118000)).toBeNull();
    expect(turnoutRateBp(null, 118000)).toBeNull();
    expect(turnoutRateBp(52000, null)).toBeNull();
    expect(turnoutRateBp(52000, 0)).toBeNull();
  });

  it('yes points are 100 x yes / (yes + no) to one decimal', () => {
    expect(yesPointsOf(61200, 28800)).toBe(68);
    expect(yesPointsOf(1, 2)).toBe(33.3);
    expect(yesPointsOf(null, 28800)).toBeNull();
    expect(yesPointsOf(0, 0)).toBeNull();
  });

  it('the headline track of the next election only', () => {
    const row = withTrack({ fee: 5000, signatures: 50, whereToFile: 'Fixture Clerk' });
    expect(headlineTrackOf(row, ELECTION_ID)).toEqual({
      feeCents: 5000,
      signatures: 50,
      whereToFile: 'Fixture Clerk',
    });
    expect(headlineTrackOf(row, null)).toEqual({
      feeCents: null,
      signatures: null,
      whereToFile: null,
    });
    expect(headlineTrackOf(row, RESULT_ID).feeCents).toBeNull();
  });
});

describe('resultPart', () => {
  it('W1: a margin with turnout over the registered count', () => {
    const part = resultPart({
      summary: summary({ lastResult: general() }),
      row: { ...ROW, lastResultElectionDate: '2024-11-05', lastResultTurnoutCheckedAt: CHECKED },
    });
    expect(part).toEqual({
      status: 'known',
      general: general(),
      retention: null,
      turnout: {
        ballots: 52000,
        base: 118000,
        baseKind: 'registered',
        rateBp: 4407,
        baseProof: { sourceUrl: 'https://example.test/fixture-registration', checkedAt: CHECKED },
      },
      conflict: false,
      checkUrl: WEBSITE,
    });
  });

  it('two counts of the registered voters give no exact turnout', () => {
    const part = resultPart({
      summary: summary({
        lastResult: general({
          turnoutConflict: {
            registered: 124000,
            basis: 'state_statistics',
            asOf: '2024-10-18',
            sourceUrl: 'https://example.test/fixture-registration-second',
          },
        }),
      }),
      row: ROW,
    });
    expect(part.turnout).toBeNull();
    expect(part.general?.turnoutConflict?.registered).toBe(124000);
  });

  it('W2 and W3: unopposed and unofficial results are passed as the general', () => {
    const unopposed = general({
      contested: false,
      nobodyElseRan: true,
      marginVotes: null,
      marginPoints: null,
    });
    expect(resultPart({ summary: summary({ lastResult: unopposed }), row: ROW })).toMatchObject({
      status: 'known',
      general: { contested: false },
    });
    const unofficial = general({ certified: false });
    expect(
      resultPart({ summary: summary({ lastResult: unofficial }), row: ROW }).general?.certified,
    ).toBe(false);
  });

  it('W4: a multi-seat margin is the general as read', () => {
    const closest = general({ totalVotes: 9800, marginVotes: 210, marginPoints: 2.1 });
    expect(
      resultPart({ summary: summary({ lastResult: closest }), row: ROW }).general?.marginPoints,
    ).toBe(2.1);
  });

  it('W5: a newer retention result replaces the general, with its own turnout', () => {
    const row: WinPathRow = {
      ...ROW,
      retentionResultId: RETENTION_ID,
      retentionElectionDate: '2024-11-05',
      retentionYesVotes: 61200,
      retentionNoVotes: 28800,
      retentionTotalVotes: 90000,
      retentionCertified: true,
      retentionRetained: true,
      retentionSourceUrl: 'https://example.test/fixture-retention',
      retentionCheckedAt: CHECKED,
      retentionTurnoutBasis: 'adults',
      retentionTurnoutDenominator: 200000,
      retentionTurnoutSourceUrl: 'https://example.test/fixture-population',
      retentionTurnoutCheckedAt: CHECKED,
    };
    const part = resultPart({ summary: summary(), row });
    expect(part).toMatchObject({
      status: 'known',
      general: null,
      retention: {
        resultId: RETENTION_ID,
        electionDate: '2024-11-05',
        yesVotes: 61200,
        noVotes: 28800,
        yesPoints: 68,
        certified: true,
        retained: true,
        proof: { sourceUrl: 'https://example.test/fixture-retention', checkedAt: CHECKED },
      },
      turnout: { ballots: 90000, base: 200000, baseKind: 'adults', rateBp: 4500 },
    });
    // Two counts of the voters that differ give no exact turnout.
    const second = {
      registered: 210000,
      basis: 'eavs' as const,
      asOf: '2024-10-18',
      sourceUrl: 'https://example.test/fixture-eavs',
      checkedAt: CHECKED,
    };
    expect(
      resultPart({
        summary: summary(),
        row: { ...row, retentionTurnoutBasis: 'registered', retentionTurnoutConflict: second },
      }).turnout,
    ).toBeNull();
    // D-1049: the part carries the stored outcome as stored, a loss above 50% and none stated alike.
    for (const retained of [false, null]) {
      expect(
        resultPart({ summary: summary(), row: { ...row, retentionRetained: retained } }).retention
          ?.retained,
      ).toBe(retained);
    }
    // An older retention result leaves the general in place.
    const older = { ...row, retentionElectionDate: '2022-11-08' };
    const withGeneral = resultPart({
      summary: summary({ lastResult: general() }),
      row: { ...older, lastResultElectionDate: '2024-11-05' },
    });
    expect(withGeneral.retention).toBeNull();
    expect(withGeneral.turnout?.rateBp).toBe(4407);
    expect(newerRetentionOf({ ...older, lastResultElectionDate: '2024-11-05' })).toBeNull();
  });

  it('W6: a part with nothing known is not_known with the jurisdiction website', () => {
    expect(resultPart({ summary: summary(), row: ROW })).toEqual({
      status: 'not_known',
      general: null,
      retention: null,
      turnout: null,
      conflict: false,
      checkUrl: WEBSITE,
    });
  });

  it('a website that is not https is never a page to check', () => {
    const plain = summary();
    const part = resultPart({
      summary: {
        ...plain,
        jurisdiction: { ...plain.jurisdiction, website: 'http://example.test' },
      },
      row: ROW,
    });
    expect(part.checkUrl).toBeNull();
  });

  it('turnout is null when the base is not known', () => {
    const part = resultPart({
      summary: summary({ lastResult: general({ turnoutDenominator: null, turnoutBasis: null }) }),
      row: ROW,
    });
    expect(part.turnout).toBeNull();
  });
});

describe('votesPart', () => {
  it('W7: an estimate with its range and Ease', () => {
    const part = votesPart({
      summary: summary({
        votesToWin: 2200,
        votesLow: 1100,
        votesHigh: 3300,
        votesEstimated: true,
        ease: 77,
        easeConfidence: 'low',
        nextElection: NEXT,
      }),
      detail: detail({
        votesBasis: 'estimate',
        easeInputs: [
          {
            key: 'votes_to_win',
            value: 2200,
            known: true,
            sourceUrl: 'https://example.test/fixture-votes',
            checkedAt: CHECKED,
            contribution: 0.1,
            note: null,
          },
        ],
      }),
    });
    expect(part).toEqual({
      status: 'known',
      votesToWin: 2200,
      votesLow: 1100,
      votesHigh: 3300,
      estimated: true,
      basis: 'estimate',
      ease: 77,
      easeConfidence: 'low',
      decidedIn: null,
      openSeat: null,
      electionDate: '2027-11-02',
      electionKind: 'general',
      proof: { sourceUrl: 'https://example.test/fixture-votes', checkedAt: CHECKED },
      checkUrl: WEBSITE,
    });
  });

  it('W8: from results, decided in the primary, the incumbent term-limited', () => {
    const part = votesPart({
      summary: summary({
        votesToWin: 4523,
        votesEstimated: false,
        ease: 46,
        easeConfidence: 'high',
        openSeat: 'term_limited',
      }),
      detail: detail({ votesBasis: 'results', decidedIn: 'primary' }),
    });
    expect(part).toMatchObject({
      status: 'known',
      votesToWin: 4523,
      estimated: false,
      basis: 'results',
      ease: 46,
      easeConfidence: 'high',
      decidedIn: 'primary',
      openSeat: 'term_limited',
      electionDate: null,
      proof: { sourceUrl: null, checkedAt: null },
    });
  });

  it('no votes to win is not_known with the jurisdiction website', () => {
    expect(votesPart({ summary: summary(), detail: detail() })).toMatchObject({
      status: 'not_known',
      votesToWin: null,
      checkUrl: WEBSITE,
    });
  });
});

describe('ballotPart', () => {
  it('W13: the deadline, fee and signatures of the headline track', () => {
    const part = ballotPart({
      summary: W13_SUMMARY,
      detail: detail(),
      row: withTrack({ fee: 5000, signatures: 50, whereToFile: 'Fixture County Clerk' }),
      today: '2027-02-01',
    });
    expect(part).toEqual({
      status: 'known',
      electionDate: '2027-11-02',
      electionKind: 'general',
      deadline: { date: '2027-03-03', time: '12:00', timezone: 'America/New_York' },
      filingStatus: 'open',
      feeCents: 5000,
      signatures: 50,
      whereToFile: 'Fixture County Clerk',
      conflict: false,
      proof: { sourceUrl: 'https://example.test/fixture-calendar', checkedAt: CHECKED },
      runPlanHref: null,
      obligations: [],
      support: [],
      checkUrl: WEBSITE,
    });
  });

  it('W14: a fee of 0 alone is known', () => {
    const part = ballotPart({
      summary: summary({ nextElection: NEXT, filingStatus: 'dates_not_known' }),
      detail: detail(),
      row: withTrack({ fee: 0, signatures: null }),
      today: '2027-02-01',
    });
    expect(part).toMatchObject({
      status: 'known',
      deadline: null,
      feeCents: 0,
      signatures: null,
    });
  });

  it('no next election is not_known and lists nothing', () => {
    const part = ballotPart({
      summary: summary(),
      detail: detail({
        financeReports: [REPORT],
        candidates: [
          candidacy(person('00000000-0000-7000-8000-000000000021', 'Fixture A'), [
            { kind: 'website', url: 'https://example.test/fixture-a' },
          ]),
        ],
      }),
      row: withTrack({ fee: 5000, signatures: 50 }),
      today: '2027-02-01',
    });
    expect(part).toMatchObject({
      status: 'not_known',
      electionDate: null,
      feeCents: null,
      signatures: null,
      obligations: [],
      support: [],
      checkUrl: WEBSITE,
    });
  });

  it('a next election with nothing about filing known is not_known', () => {
    const part = ballotPart({
      summary: summary({ nextElection: NEXT, filingStatus: 'dates_not_known' }),
      detail: detail(),
      row: withTrack({ fee: null, signatures: null }),
      today: '2027-02-01',
    });
    expect(part.status).toBe('not_known');
  });

  it('ballotPart carries the run plan link, obligations and support links', () => {
    const candidate = person('00000000-0000-7000-8000-000000000021', 'Fixture Candidate');
    const plainOnly = person('00000000-0000-7000-8000-000000000022', 'Fixture Plain');
    const otherElection = person('00000000-0000-7000-8000-000000000023', 'Fixture Later');
    const part = ballotPart({
      // A state whose rules module has a run plan for county commissions (L-run-plan).
      summary: { ...W13_SUMMARY, state: 'WA' },
      detail: detail({
        financeReports: [REPORT],
        candidates: [
          candidacy(candidate, [
            { kind: 'website', url: 'https://example.test/fixture-campaign' },
            { kind: 'donate', url: 'https://example.test/fixture-donate' },
          ]),
          candidacy(plainOnly, [{ kind: 'website', url: 'http://example.test/fixture-plain' }]),
          candidacy(
            otherElection,
            [{ kind: 'website', url: 'https://example.test/fixture-later' }],
            RESULT_ID,
          ),
        ],
      }),
      row: withTrack({ fee: 5000, signatures: 50 }),
      today: '2027-03-01',
    });
    expect(part.runPlanHref).toBe('/office/fixture-county-commission/run');
    expect(part.obligations).toEqual([
      {
        kind: 'pre-election report',
        dueOn: '2027-04-15',
        proof: { sourceUrl: 'https://example.test/fixture-statute', checkedAt: CHECKED },
      },
    ]);
    // The http-only candidate and the candidate of another election are left out.
    expect(part.support).toEqual([
      {
        personId: candidate.id,
        name: 'Fixture Candidate',
        campaignUrl: 'https://example.test/fixture-campaign',
        donateUrl: 'https://example.test/fixture-donate',
        volunteerUrl: null,
        proof: { sourceUrl: 'https://example.test/fixture-candidate-list', checkedAt: CHECKED },
      },
    ]);
    // The fixture state has no run plan.
    expect(
      ballotPart({
        summary: W13_SUMMARY,
        detail: detail(),
        row: withTrack({ fee: 5000, signatures: 50 }),
        today: '2027-03-01',
      }).runPlanHref,
    ).toBeNull();
  });

  it('support lists at most 20 candidates', () => {
    const candidates = Array.from({ length: 25 }, (_, index) =>
      candidacy(
        person(
          `00000000-0000-7000-8000-0000000001${String(index).padStart(2, '0')}`,
          `Fixture ${String(index)}`,
        ),
        [{ kind: 'volunteer', url: `https://example.test/fixture-${String(index)}` }],
      ),
    );
    const part = ballotPart({
      summary: W13_SUMMARY,
      detail: detail({ candidates }),
      row: withTrack({ fee: 5000, signatures: 50 }),
      today: '2027-02-01',
    });
    expect(part.support).toHaveLength(20);
    expect(part.support[0]).toMatchObject({
      name: 'Fixture 0',
      volunteerUrl: 'https://example.test/fixture-0',
    });
  });

  it("the election's deadline conflict is flagged", () => {
    const part = ballotPart({
      summary: W13_SUMMARY,
      detail: detail({
        nextElectionDetail: {
          id: ELECTION_ID,
          officeId: '00000000-0000-7000-8000-000000000015',
          electionDate: '2027-11-02',
          electionDateMeta: null,
          kind: 'general',
          party: null,
          turnoutClass: 'odd_year_general',
          filingOpens: null,
          filingDeadline: { date: '2027-03-03', time: '12:00', timezone: 'America/New_York' },
          petitionDue: null,
          deadlineBasis: 'scraped',
          deadlineConflict: [
            {
              track: 'nonpartisan',
              field: 'closes_on',
              computed: { value: '2027-03-04', ruleCitation: 'Fixture Code 1-2-3' },
              scraped: {
                value: '2027-03-03',
                sourceUrl: 'https://example.test/fixture-calendar',
                quote: null,
                checkedAt: CHECKED,
              },
            },
          ],
          filingStatus: 'open',
          tracks: [],
          candidatesCount: 0,
        },
      }),
      row: withTrack({ fee: 5000, signatures: 50 }),
      today: '2027-02-01',
    });
    expect(part.conflict).toBe(true);
  });
});

describe('buildWinPath', () => {
  it('the money and record parts are passed through as the builders return them', () => {
    const money: WinMoneyPart = {
      status: 'not_known',
      holders: [],
      benchmark: {
        medianReceiptsCents: null,
        medianSpentCents: null,
        spentSample: null,
        sample: 3,
        cycles: [2024, 2022],
        groupLevel: 'state',
        checkedAt: CHECKED,
      },
      checkUrl: 'https://www.fec.gov/data/candidates/',
    };
    const record: WinRecordPart = {
      status: 'not_shown',
      personId: null,
      name: null,
      topics: [],
      recordHref: null,
      checkUrl: null,
    };
    const path = buildWinPath({
      summary: W13_SUMMARY,
      detail: detail(),
      row: withTrack({ fee: 5000, signatures: 50 }),
      money,
      record,
      today: '2027-02-01',
    });
    expect(path.money).toBe(money);
    expect(path.record).toBe(record);
    expect(path.result.status).toBe('not_known');
    expect(path.votes.status).toBe('not_known');
    expect(path.ballot.status).toBe('known');
  });
});
