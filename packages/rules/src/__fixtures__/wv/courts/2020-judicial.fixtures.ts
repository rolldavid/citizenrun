// The 2020 nonpartisan judicial election held with the primary: the Secretary of State's 2020
// elections calendar (a Wayback Machine copy of its own page, D-955), with the candidate filing
// period and the write-in deadline (PIPE-rules-fixtures). The fixture holds the contests; the filing
// cases need a holiday calendar of 2019 to 2021, which the federal list does not serve, so they are
// exported for the state test, which runs them with the state's holidays.
import type { RulesFixture } from '../../../types.ts';
import { KANAWHA_MAGISTRATE, SUPREME_JUSTICE } from './offices.ts';

type FixtureCase = RulesFixture['cases'][number];

const ELECTION = 'PRIMARY ELECTION – May 12, 2020';
const FILING =
  'January 13 ‐ January 25, 2020 (Deadline is 11:59 p.m.) … Candidate Filing Period Not earlier than 2nd Monday in January and not later than last Saturday in January preceding primary election, candidates for nomination or election in the Primary Election file certificates of announcement of candidacy and filing fee with: … Must be received before midnight E.S.T. or, if mailed, be postmarked by the U.S. Postal Service before midnight, E.S.T on the last day of filing, January 25. … February 11, 2020 … Last Day for Candidate to Withdraw from Primary Election A candidate who has filed a certificate of announcement and wishes to withdraw and decline to stand as a candidate for office shall file a signed, notarized statement of withdrawal with the same officer with whom the certificate of announcement was filed; this statement must be received not later than the 3rd Tuesday following the candidate filing deadline.';
const CONTEST = { date: '2020-05-12', kind: 'general', party: null } as const;
const CERTIFICATE = {
  track: 'nonpartisan',
  opensOn: '2020-01-13',
  closesOn: '2020-01-25',
  closesTime: '23:59',
  withdrawalDeadline: '2020-02-11',
} as const;

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title:
      'West Virginia Secretary of State, 2020 Elections Calendar (web.archive.org capture 20190915104912)',
    url: 'https://sos.wv.gov/FormSearch/Elections/Informational/West%20Virginia%20Elections%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '9a5e09b122184d62df56f13d6ad4299457c5db93a41b7b025a0750e965daa206',
  },
  contests: [
    {
      id: 'wv-2020-supreme-contests',
      office: SUPREME_JUSTICE,
      year: 2020,
      expect: [CONTEST],
      quote: `${ELECTION} … Races on the ballot in 2020: … Justice of the Supreme Court`,
    },
    {
      id: 'wv-2020-magistrate-contests',
      office: KANAWHA_MAGISTRATE,
      year: 2020,
      expect: [CONTEST],
      quote: `${ELECTION} … Races on the ballot in 2020: … Magistrate`,
    },
  ],
  cases: [],
};

/** The 2020 filing cases, for the state test (the family test's federal list starts in 2021). */
export const STATE_TEST_CASES: readonly FixtureCase[] = [
    {
      id: 'wv-2020-supreme-certificate',
      office: SUPREME_JUSTICE,
      contest: CONTEST,
      expect: [CERTIFICATE],
      quote: FILING,
    },
    {
      id: 'wv-2020-magistrate-certificate',
      office: KANAWHA_MAGISTRATE,
      contest: CONTEST,
      expect: [CERTIFICATE],
      quote: FILING,
    },
    {
      id: 'wv-2020-supreme-write-in',
      office: SUPREME_JUSTICE,
      contest: CONTEST,
      expect: [{ track: 'write_in', closesOn: '2020-03-24' }],
      quote:
        'March 24, 2020 … Write‐In Candidate Filing Deadline for Election of ONLY Nonpartisan offices: 1. Justice of the Supreme Court … Eligible persons who seek to be elected by write‐in votes to an office which is to be filled at the Primary Election shall file a … write‐in candidate’s certificate of announcement by the 49th day before the Primary Election.',
    },
];
