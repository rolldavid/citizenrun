import {
  lastResultRegisteredTurnout,
  officeSummaryFixture,
  officeSummaryWonBy,
  partyLabelNonpartisanFixture,
  partyLabelPartyFixture,
  partyLabelUnknownFixture,
  resultRetention,
} from './civic.fixtures.ts';
import type { FieldMeta } from './common.ts';
import type { OfficeSummary, ResultView } from './civic.ts';
import { moneyShareKey } from './shares.ts';
import type { ShareOfficeRef, SharePerson, ShareSource, SharedThing } from './shares.ts';

// Made-up shares of every kind in every state, with the longest and the thinnest a card meets. The
// places are fixtures in the state ZZ and every address is at example.test.

const HOLDER_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6001';
const LONG_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6002';
const THIN_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6003';
const RESULT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6004';
const SEAT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6005';
const LONG_SEAT_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6006';
const ELECTION_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6007';
const LONG_NAME = 'Maximiliana Fixture-Longworthington de la Fuente y Santibáñez III';
const LONG_OFFICE =
  'Fixture Consolidated Metropolitan Water and Sanitation District Board of Directors, Division 14';
const LONG_PLACE = 'Fixture Unified Township of Upper Longmeadow-on-the-Marsh';
const LONG_TITLE =
  'An act relating to the maintenance of rural fixture bridges, the reporting of their condition to the public each year, and making an appropriation therefor';

/** A note at the limit of 280 code points. */
export const SHARE_LONG_NOTE = 'A long fixture note about this seat. '.repeat(8).slice(0, 280);

const CHECKED_AT = '2027-01-15T10:00:00.000Z';

const deadlineProof = (confidence: FieldMeta['confidence']): FieldMeta => ({
  sourceUrl: 'https://elections.example.test/fixture-calendar',
  quote: 'Fixture quote.',
  confidence,
  checkedAt: CHECKED_AT,
  ruleCitation: null,
  asOf: '2027-01-15',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
});

const source = (path: string, extra: Partial<ShareSource> = {}): ShareSource => ({
  url: `https://records.example.test/${path}`,
  domain: 'records.example.test',
  checkedAt: CHECKED_AT,
  confidence: null,
  ...extra,
});

const treasurer: ShareOfficeRef = {
  id: officeSummaryFixture.id,
  slug: officeSummaryFixture.slug,
  title: 'Treasurer',
  officeTypeId: 'county-treasurer',
  level: 'county',
  place: 'Fixture County',
  state: 'ZZ',
};
const longSeat: ShareOfficeRef = {
  ...treasurer,
  id: LONG_SEAT_ID,
  slug: 'fixture-water-board-division-14',
  title: LONG_OFFICE,
  officeTypeId: 'water-district-board',
  level: 'special',
  place: LONG_PLACE,
};
const senator: ShareOfficeRef = {
  ...treasurer,
  id: SEAT_ID,
  slug: 'fixture-state-senate-12',
  title: 'State Senator, District 12',
  officeTypeId: 'state-senate',
  level: 'state',
  place: 'Fixture State',
};

const holder: SharePerson = {
  id: HOLDER_ID,
  slug: 'fixture-holder',
  name: 'Fixture Holder',
  avatar: {
    kind: 'image',
    key: 'people/fixture-holder/320.jpg',
    url: 'https://example.test/people/fixture-holder/320.jpg',
    width: 320,
    height: 320,
    blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
    thumb: null,
    poster: null,
    durationMs: null,
  },
  avatarCredit: 'Fixture State Photo Office',
  party: partyLabelPartyFixture,
  standing: 'holds',
  office: senator,
  since: '2023-01-10',
  until: null,
  electionDate: null,
};
const longPerson: SharePerson = {
  ...holder,
  id: LONG_ID,
  slug: 'fixture-long-person',
  name: LONG_NAME,
  avatar: null,
  avatarCredit: null,
  party: partyLabelNonpartisanFixture,
  standing: 'candidate',
  office: longSeat,
  since: null,
  electionDate: '2027-11-02',
};
const thinPerson: SharePerson = {
  ...holder,
  id: THIN_ID,
  slug: 'fixture-thin-person',
  name: 'Fixture Li',
  avatar: null,
  avatarCredit: null,
  party: partyLabelUnknownFixture,
  standing: 'none',
  office: null,
  since: null,
};
const former: SharePerson = {
  ...holder,
  standing: 'term_ended',
  since: '2019-01-08',
  until: '2027-01-12',
};

/** A senator who left before the term ended: the office is an earlier one. */
const formerHolder: SharePerson = { ...former, standing: 'held', until: '2025-06-30' };

const openSeat: OfficeSummary = {
  ...officeSummaryFixture,
  payAnnualCents: 7_200_000,
  payKind: 'salary',
  votesToWin: 5_400,
  votesEstimated: true,
  nextElection: {
    id: ELECTION_ID,
    electionDate: '2027-11-02',
    kind: 'general',
    party: null,
  },
  nextVote: { electionDate: '2027-11-02', kind: 'general', expected: false },
  filingOpens: null,
  filingDeadline: { date: '2027-03-05', time: '12:00', timezone: 'America/Chicago' },
  filingStatus: 'open',
  openSeat: 'not_running',
  fieldMeta: { payAnnualCents: deadlineProof('high'), filingDeadline: deadlineProof('high') },
};
const longOffice: OfficeSummary = {
  ...openSeat,
  id: LONG_SEAT_ID,
  slug: longSeat.slug,
  title: LONG_OFFICE,
  officeTypeId: longSeat.officeTypeId,
  level: 'special',
  jurisdiction: {
    ...openSeat.jurisdiction,
    name: LONG_PLACE,
    kind: 'special_district',
    timezone: null,
  },
  filingDeadline: { date: '2027-03-05', time: null, timezone: null },
  fieldMeta: { filingDeadline: deadlineProof('low') },
};
const endedOffice: OfficeSummary = { ...officeSummaryFixture, endedOn: '2026-12-31' };

const result: ResultView = {
  ...resultRetention,
  id: RESULT_ID,
  electionDate: '2026-11-03',
  kind: 'general',
  turnoutClass: 'midterm_general',
  totalVotes: 21_044,
  turnoutPct: 41,
  winnerVotes: 10_678,
  marginVotes: 312,
  contested: true,
  candidates: [
    { name: 'Fixture Holder', party: null, votes: 10_678, winner: true },
    { name: 'Fixture Runner', party: null, votes: 10_366, winner: false },
  ],
  certified: true,
  retention: null,
};
const RESULT_VALUES = {
  office: 'Treasurer',
  place: 'Fixture County',
  electionDate: '2026-11-03',
} as const;
const resultOffice: OfficeSummary = {
  ...officeSummaryWonBy,
  id: treasurer.id,
  slug: treasurer.slug,
  title: 'Treasurer',
  lastResult: lastResultRegisteredTurnout,
};

const VOTE_KEY = `fixture:2027:h112|${HOLDER_ID}`;
const VOTE_HREF = '/c/fixture-holder/record/votes?vote=fixture%3A2027%3Ah112';
const MONEY_KEY = moneyShareKey({ personId: HOLDER_ID, scope: 'ZZ', cycle: 2026 });

const HOLDER_SUBJECT = { name: 'Fixture Holder', place: 'Fixture State' };
const COUNTY_SUBJECT = { name: 'Treasurer', place: 'Fixture County' };

const HELD = { state: 'under_review', statement: null, details: null, source: null } as const;
const GONE = {
  state: 'gone',
  href: null,
  subject: null,
  statement: null,
  details: null,
  source: null,
} as const;

const SENATE_CAMPAIGN = {
  office: 'State Senator, District 12',
  place: 'Fixture State',
  state: 'ZZ',
} as const;

const voteDetails = {
  person: holder,
  vote: {
    option: 'yes',
    date: '2027-02-18',
    body: 'Fixture State Senate',
    measure: { slug: 'fixture-sb-12', identifier: 'SB 12', title: 'Fixture bridge repair fund' },
    issueId: null,
    motion: 'Third reading and final passage',
    yesMeant: null,
    result: 'Passed',
  },
} as const;

const FEDERAL_MONEY = {
  scope: 'federal',
  level: 'federal',
  scopeName: null,
  campaign: null,
  cycle: 2026,
  from: '2025-01-01',
  through: '2026-09-30',
  raisedCents: 51_200_000,
  smallDonorShareBp: null,
} as const;

/** One share for each kind and state, and the edges a card must draw. */
export const sharedFixtures = {
  officeOpen: {
    type: 'office',
    key: openSeat.id,
    state: 'ok',
    href: '/office/fixture-county-treasurer',
    subject: COUNTY_SUBJECT,
    statement: {
      template: 'share.office_filing',
      values: {
        office: 'Treasurer',
        place: 'Fixture County',
        state: 'ZZ',
        closesOn: '2027-03-05',
        confidence: 'high',
      },
    },
    details: { office: openSeat },
    source: {
      url: 'https://elections.example.test/fixture-calendar',
      domain: 'elections.example.test',
      checkedAt: CHECKED_AT,
      confidence: 'high',
    },
  },
  officeThin: {
    type: 'office',
    key: officeSummaryFixture.id,
    state: 'ok',
    href: '/office/fixture-county-treasurer',
    subject: COUNTY_SUBJECT,
    statement: {
      template: 'share.office',
      values: { office: 'Treasurer', place: 'Fixture County', state: 'ZZ' },
    },
    details: { office: officeSummaryFixture },
    source: null,
  },
  officeLong: {
    type: 'office',
    key: LONG_SEAT_ID,
    state: 'ok',
    href: '/office/fixture-water-board-division-14',
    subject: { name: LONG_OFFICE, place: LONG_PLACE },
    statement: {
      template: 'share.office_filing',
      values: {
        office: LONG_OFFICE,
        place: LONG_PLACE,
        state: 'ZZ',
        closesOn: '2027-03-05',
        confidence: 'low',
      },
    },
    details: { office: longOffice },
    source: {
      url: 'https://elections.example.test/fixture-calendar',
      domain: 'elections.example.test',
      checkedAt: CHECKED_AT,
      confidence: 'low',
    },
  },
  officeEnded: {
    type: 'office',
    key: endedOffice.id,
    state: 'ok',
    href: '/office/fixture-county-treasurer',
    subject: COUNTY_SUBJECT,
    statement: {
      template: 'share.office_ended',
      values: { office: 'Treasurer', place: 'Fixture County', state: 'ZZ', endedOn: '2026-12-31' },
    },
    details: { office: endedOffice },
    source: null,
  },
  officeGone: { type: 'office', key: LONG_SEAT_ID, ...GONE },

  personHolds: {
    type: 'person',
    key: HOLDER_ID,
    state: 'ok',
    href: '/c/fixture-holder',
    subject: HOLDER_SUBJECT,
    statement: {
      template: 'share.person_holds',
      values: {
        name: 'Fixture Holder',
        office: 'State Senator, District 12',
        place: 'Fixture State',
        since: '2023-01-10',
      },
    },
    details: { person: holder },
    source: null,
  },
  personTermEnded: {
    type: 'person',
    key: HOLDER_ID,
    state: 'ok',
    href: '/c/fixture-holder',
    subject: HOLDER_SUBJECT,
    statement: {
      template: 'share.person_term_ended',
      values: {
        name: 'Fixture Holder',
        office: 'State Senator, District 12',
        place: 'Fixture State',
        endedOn: '2027-01-12',
      },
    },
    details: { person: former },
    source: null,
  },
  personLong: {
    type: 'person',
    key: LONG_ID,
    state: 'ok',
    href: '/c/fixture-long-person',
    subject: { name: LONG_NAME, place: LONG_PLACE },
    statement: {
      template: 'share.person_candidate',
      values: {
        name: LONG_NAME,
        office: LONG_OFFICE,
        place: LONG_PLACE,
        electionDate: '2027-11-02',
      },
    },
    details: { person: longPerson },
    source: null,
  },
  personThin: {
    type: 'person',
    key: THIN_ID,
    state: 'ok',
    href: '/c/fixture-thin-person',
    subject: { name: 'Fixture Li', place: null },
    statement: { template: 'share.person', values: { name: 'Fixture Li' } },
    details: { person: thinPerson },
    source: null,
  },
  personGone: { type: 'person', key: THIN_ID, ...GONE },

  voteYes: {
    type: 'vote',
    key: VOTE_KEY,
    state: 'ok',
    href: VOTE_HREF,
    subject: HOLDER_SUBJECT,
    statement: {
      template: 'share.vote',
      values: { name: 'Fixture Holder', option: 'yes', identifier: 'SB 12' },
    },
    details: voteDetails,
    source: source('rolls/112'),
  },
  /** Corrected since it was shared: the card shows the new option. */
  voteChanged: {
    type: 'vote',
    key: VOTE_KEY,
    state: 'changed',
    href: VOTE_HREF,
    subject: HOLDER_SUBJECT,
    statement: {
      template: 'share.vote',
      values: { name: 'Fixture Holder', option: 'no', identifier: 'SB 12' },
    },
    details: { ...voteDetails, vote: { ...voteDetails.vote, option: 'no' } },
    source: source('rolls/112'),
  },
  /** A yes on a motion that stopped the measure, by a person with a long name. */
  voteMotionLong: {
    type: 'vote',
    key: `fixture:2027:h113|${LONG_ID}`,
    state: 'ok',
    href: '/c/fixture-long-person/record/votes?vote=fixture%3A2027%3Ah113',
    subject: { name: LONG_NAME, place: LONG_PLACE },
    statement: {
      template: 'share.vote_motion',
      values: { name: LONG_NAME, option: 'yes', identifier: 'Ordinance 2027-0418-A' },
    },
    details: {
      person: longPerson,
      vote: {
        ...voteDetails.vote,
        body: LONG_OFFICE,
        measure: {
          slug: 'fixture-ordinance-2027-0418-a',
          identifier: 'Ordinance 2027-0418-A',
          title: LONG_TITLE,
        },
        motion: 'Motion to postpone indefinitely',
        yesMeant: 'stopped_measure',
        result: 'Motion adopted by the members present and voting',
      },
    },
    source: source('minutes/2027-02-18.pdf'),
  },
  /** An absence, with no result on record. */
  voteAbsentThin: {
    type: 'vote',
    key: `fixture:2027:h114|${THIN_ID}`,
    state: 'ok',
    href: '/c/fixture-thin-person/record/votes?vote=fixture%3A2027%3Ah114',
    subject: { name: 'Fixture Li', place: null },
    statement: {
      template: 'share.vote',
      values: { name: 'Fixture Li', option: 'absent', identifier: 'HB 7' },
    },
    details: {
      person: thinPerson,
      vote: {
        ...voteDetails.vote,
        option: 'absent',
        measure: { slug: 'fixture-hb-7', identifier: 'HB 7', title: 'Fixture parks' },
        result: null,
      },
    },
    source: source('rolls/114'),
  },
  /** By a candidate: the office under the name is one they run for and do not hold. */
  voteCandidate: {
    type: 'vote',
    key: `fixture:2027:h112|${LONG_ID}`,
    state: 'ok',
    href: '/c/fixture-long-person/record/votes?vote=fixture%3A2027%3Ah112',
    subject: { name: LONG_NAME, place: LONG_PLACE },
    statement: {
      template: 'share.vote',
      values: { name: LONG_NAME, option: 'yes', identifier: 'SB 12' },
    },
    details: { ...voteDetails, person: longPerson },
    source: source('rolls/112'),
  },
  /** By a former holder, on a measure of a topic. */
  voteFormer: {
    type: 'vote',
    key: VOTE_KEY,
    state: 'ok',
    href: '/c/fixture-holder/record/rent-housing?vote=fixture%3A2027%3Ah112',
    subject: HOLDER_SUBJECT,
    statement: {
      template: 'share.vote',
      values: { name: 'Fixture Holder', option: 'no', identifier: 'SB 12' },
    },
    details: {
      person: formerHolder,
      vote: { ...voteDetails.vote, option: 'no', date: '2025-02-18', issueId: 'rent-housing' },
    },
    source: source('rolls/112'),
  },
  /** By a holder, on a measure of a topic. */
  voteIssue: {
    type: 'vote',
    key: VOTE_KEY,
    state: 'ok',
    href: '/c/fixture-holder/record/rent-housing?vote=fixture%3A2027%3Ah112',
    subject: HOLDER_SUBJECT,
    statement: {
      template: 'share.vote',
      values: { name: 'Fixture Holder', option: 'yes', identifier: 'SB 12' },
    },
    details: { ...voteDetails, vote: { ...voteDetails.vote, issueId: 'rent-housing' } },
    source: source('rolls/112'),
  },
  /** The body is not known, and the source gives the measure no name of its own. */
  voteNoBody: {
    type: 'vote',
    key: VOTE_KEY,
    state: 'ok',
    href: VOTE_HREF,
    subject: HOLDER_SUBJECT,
    statement: {
      template: 'share.vote',
      values: { name: 'Fixture Holder', option: 'yes', identifier: 'SB 12' },
    },
    details: {
      person: holder,
      vote: {
        ...voteDetails.vote,
        body: null,
        measure: { slug: 'fixture-sb-12', identifier: 'SB 12', title: null },
      },
    },
    source: source('rolls/112'),
  },
  voteUnderReview: {
    type: 'vote',
    key: VOTE_KEY,
    href: VOTE_HREF,
    subject: HOLDER_SUBJECT,
    ...HELD,
  },
  voteGone: { type: 'vote', key: VOTE_KEY, ...GONE },

  moneyRaised: {
    type: 'money',
    key: MONEY_KEY,
    state: 'ok',
    href: '/c/fixture-holder/funding',
    subject: HOLDER_SUBJECT,
    statement: {
      template: 'share.money',
      values: {
        name: 'Fixture Holder',
        raisedCents: 4_820_000,
        cycle: 2026,
        level: 'state',
        through: '2026-09-30',
      },
    },
    details: {
      person: holder,
      money: {
        scope: 'ZZ',
        level: 'state',
        scopeName: null,
        campaign: SENATE_CAMPAIGN,
        cycle: 2026,
        from: '2025-01-01',
        through: '2026-09-30',
        raisedCents: 4_820_000,
        smallDonorShareBp: 3_100,
      },
    },
    source: source('campaigns/fixture-holder'),
  },
  /** A local campaign with a large total, no share of small givers and no page to link to. */
  moneyLong: {
    type: 'money',
    key: moneyShareKey({ personId: LONG_ID, scope: 'ZZ-FIXT', cycle: 2027 }),
    state: 'ok',
    href: '/c/fixture-long-person/funding',
    subject: { name: LONG_NAME, place: LONG_PLACE },
    statement: {
      template: 'share.money',
      values: {
        name: LONG_NAME,
        raisedCents: 123_456_789_00,
        cycle: 2027,
        level: 'local',
        through: '2027-06-30',
      },
    },
    details: {
      person: longPerson,
      money: {
        scope: 'ZZ-FIXT',
        level: 'local',
        scopeName: LONG_PLACE,
        campaign: { office: LONG_OFFICE, place: LONG_PLACE, state: 'ZZ' },
        cycle: 2027,
        from: null,
        through: '2027-06-30',
        raisedCents: 123_456_789_00,
        smallDonorShareBp: null,
      },
    },
    source: null,
  },
  /** A campaign that reported raising nothing: a real zero. */
  moneyZero: {
    type: 'money',
    key: moneyShareKey({ personId: THIN_ID, scope: 'federal', cycle: 2026 }),
    state: 'ok',
    href: '/c/fixture-thin-person/funding',
    subject: { name: 'Fixture Li', place: null },
    statement: {
      template: 'share.money',
      values: {
        name: 'Fixture Li',
        raisedCents: 0,
        cycle: 2026,
        level: 'federal',
        through: '2026-06-30',
      },
    },
    details: {
      person: thinPerson,
      money: {
        scope: 'federal',
        level: 'federal',
        scopeName: null,
        campaign: null,
        cycle: 2026,
        from: '2025-01-01',
        through: '2026-06-30',
        raisedCents: 0,
        smallDonorShareBp: null,
      },
    },
    source: source('candidates/fixture-li'),
  },
  /** A state senator's campaign for Congress: the money is not the state seat's. */
  moneyOtherOffice: {
    type: 'money',
    key: moneyShareKey({ personId: HOLDER_ID, scope: 'federal', cycle: 2026 }),
    state: 'ok',
    href: '/c/fixture-holder/funding?cycle=2026',
    subject: HOLDER_SUBJECT,
    statement: {
      template: 'share.money',
      values: {
        name: 'Fixture Holder',
        raisedCents: 51_200_000,
        cycle: 2026,
        level: 'federal',
        through: '2026-09-30',
      },
    },
    details: {
      person: holder,
      money: {
        ...FEDERAL_MONEY,
        campaign: {
          office: 'U.S. Representative, District 3',
          place: 'Fixture State',
          state: 'ZZ',
        },
      },
    },
    source: source('candidates/fixture-holder'),
  },
  /** By a former holder, with no filing that names the office. */
  moneyFormer: {
    type: 'money',
    key: moneyShareKey({ personId: HOLDER_ID, scope: 'federal', cycle: 2026 }),
    state: 'ok',
    href: '/c/fixture-holder/funding?cycle=2026',
    subject: HOLDER_SUBJECT,
    statement: {
      template: 'share.money',
      values: {
        name: 'Fixture Holder',
        raisedCents: 51_200_000,
        cycle: 2026,
        level: 'federal',
        through: '2026-09-30',
      },
    },
    details: { person: formerHolder, money: FEDERAL_MONEY },
    source: source('candidates/fixture-holder'),
  },
  moneyUnderReview: {
    type: 'money',
    key: MONEY_KEY,
    href: '/c/fixture-holder/funding',
    subject: HOLDER_SUBJECT,
    ...HELD,
  },
  moneyGone: { type: 'money', key: MONEY_KEY, ...GONE },

  resultWon: {
    type: 'result',
    key: RESULT_ID,
    state: 'ok',
    href: '/office/fixture-county-treasurer',
    subject: COUNTY_SUBJECT,
    statement: {
      template: 'share.result_won',
      values: { ...RESULT_VALUES, certified: true, winner: 'Fixture Holder', count: 312 },
    },
    details: { office: resultOffice, result },
    source: source('results/2026'),
  },
  /** The count was corrected after the share, and is not certified yet. */
  resultChanged: {
    type: 'result',
    key: RESULT_ID,
    state: 'changed',
    href: '/office/fixture-county-treasurer',
    subject: COUNTY_SUBJECT,
    statement: {
      template: 'share.result_won',
      values: { ...RESULT_VALUES, certified: false, winner: 'Fixture Holder', count: 1 },
    },
    details: { office: resultOffice, result: { ...result, marginVotes: 1, certified: false } },
    source: source('results/2026'),
  },
  resultUnopposed: {
    type: 'result',
    key: RESULT_ID,
    state: 'ok',
    href: '/office/fixture-county-treasurer',
    subject: COUNTY_SUBJECT,
    statement: {
      template: 'share.result_unopposed',
      // The names are not on file, and the winner's votes are not all of them.
      values: { ...RESULT_VALUES, certified: true, winner: null, nobodyElseRan: false },
    },
    details: {
      office: resultOffice,
      result: { ...result, marginVotes: null, contested: false, candidates: null },
    },
    source: source('results/2026'),
  },
  /** Several seats filled in one contest, with a long office and place. */
  resultDecidedLong: {
    type: 'result',
    key: RESULT_ID,
    state: 'ok',
    href: '/office/fixture-water-board-division-14',
    subject: { name: LONG_OFFICE, place: LONG_PLACE },
    statement: {
      template: 'share.result_decided',
      values: {
        office: LONG_OFFICE,
        place: LONG_PLACE,
        electionDate: '2026-11-03',
        certified: true,
        count: 1_048_576,
      },
    },
    details: {
      office: { ...longOffice, seats: 3 },
      result: { ...result, marginVotes: 1_048_576, candidates: null },
    },
    source: source('results/2026'),
  },
  resultRetention: {
    type: 'result',
    key: resultRetention.id,
    state: 'ok',
    href: '/office/fixture-county-treasurer',
    subject: COUNTY_SUBJECT,
    statement: {
      template: 'share.result_retention',
      values: { ...RESULT_VALUES, certified: true, retained: true, yesPct: 61 },
    },
    details: { office: resultOffice, result: resultRetention },
    source: source('results/2026'),
  },
  /** Nothing is known but that the result is in. */
  resultThin: {
    type: 'result',
    key: RESULT_ID,
    state: 'ok',
    href: '/office/fixture-county-treasurer',
    subject: COUNTY_SUBJECT,
    statement: { template: 'share.result_in', values: { ...RESULT_VALUES, certified: false } },
    details: {
      office: officeSummaryFixture,
      result: {
        ...result,
        totalVotes: null,
        turnoutPct: null,
        winnerVotes: null,
        marginVotes: null,
        contested: null,
        candidates: null,
        certified: false,
        sourceUrl: null,
        checkedAt: null,
      },
    },
    source: null,
  },
  resultGone: { type: 'result', key: RESULT_ID, ...GONE },
} as const satisfies Record<string, SharedThing>;
export type SharedFixtureName = keyof typeof sharedFixtures;
