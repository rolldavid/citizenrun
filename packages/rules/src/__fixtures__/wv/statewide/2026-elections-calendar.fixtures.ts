import type { RulesFixture } from '../../../types.ts';
import { DELEGATE, GOVERNOR, SENATOR, US_REPRESENTATIVE, US_SENATOR } from './offices.ts';

// The Secretary of State's 2026 Elections Calendar (revised July 27, 2026). A quote joins the
// calendar's entries for one case; "…" marks the text between them that is left out.
const ELECTIONS = 'PRIMARY ELECTION – May 12, 2026 GENERAL ELECTION – November 3, 2026';
const RACES =
  'Races on the ballot in 2026: - U.S. Senate - U.S. House of Representatives - WV Supreme Court of Appeals (Unexpired Term) - Judge of the Intermediate Court of Appeals - State Senate - House of Delegates';
const WINDOW =
  'January 12 - January 31, 2026 Candidate Filing Period Not earlier than 2nd Monday in January and not later than last Saturday in January preceding Primary Election, candidates for nomination or election in the Primary Election file certificates of announcement of candidacy and filing fee with: • The Secretary of State for statewide races, legislature, offices to be filled by voters of more than one county, and judicial offices, excluding magistrate; … Hours for in-person filing on the final day, January 31, 2026: • Secretary of State: 9:00 a.m. until 11:59 p.m. … February 17, 2026 Last Day for Candidate to Withdraw from Primary Election To withdraw from the Primary Election ballot, a candidate must file a notarized statement of withdrawal with the same officer with whom the certificate of announcement was filed no later than the close of business on the 3rd Tuesday following the close of the candidate filing period.';
const NO_PARTY =
  'August 3, 2026 Deadline for No Party Organization/Unaffiliated Candidates to File Nominating Petitions, Certificate of Announcements and Pay Filing Fee No later than August 3 preceding the General Election, certificates nominating candidates are to be filed with the Secretary of State or the County Clerk, depending upon the office being sought. … Note: The deadline in code is August 1. However, that deadline falls on a Saturday in 2026, so the deadline is extended to the next business day per W. Va. Code § 2-2-2.';
const WRITE_IN =
  'September 15, 2026 Write-In Candidate Filing Deadline for General Election Eligible persons who seek to be elected by write-in votes to an office which is to be filled at the General Election shall file a write-in candidate’s certificate of announcement by the 49th day before the General Election.';

const CONTESTS = [
  { date: '2026-05-12', kind: 'primary', party: 'democratic' },
  { date: '2026-05-12', kind: 'primary', party: 'republican' },
  { date: '2026-11-03', kind: 'general', party: null },
] as const;
const PRIMARY = CONTESTS[1];
const GENERAL = CONTESTS[2];

type Case = RulesFixture['cases'][number];

function primary(name: string, office: Case['office']): Case {
  return {
    id: `wv-2026-${name}-primary`,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2026-01-12',
        closesOn: '2026-01-31',
        closesTime: '23:59',
        withdrawalDeadline: '2026-02-17',
      },
    ],
    quote: WINDOW,
  };
}

function noParty(name: string, office: Case['office']): Case {
  return {
    id: `wv-2026-${name}-independent`,
    office,
    contest: GENERAL,
    expect: [{ track: 'independent', closesOn: '2026-08-03', closesTime: null }],
    quote: NO_PARTY,
  };
}

function writeIn(name: string, office: Case['office']): Case {
  return {
    id: `wv-2026-${name}-write-in`,
    office,
    contest: GENERAL,
    expect: [{ track: 'write_in', closesOn: '2026-09-15', closesTime: null }],
    quote: WRITE_IN,
  };
}

const OFFICES: readonly (readonly [string, Case['office']])[] = [
  ['senate', SENATOR],
  ['house', DELEGATE],
  ['us-house', US_REPRESENTATIVE],
  ['us-senate', US_SENATOR],
];

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title: '2026 Elections Calendar',
    url: 'https://sos.wv.gov/media/467/download?inline',
    retrievedOn: '2026-12-07',
    sha256: '7300cac51a622452919660a96e13abd37e6597b076894943e59d39b060cd5363',
  },
  contests: [
    ...OFFICES.map(([name, office]) => ({
      id: `wv-2026-${name}-contests`,
      office,
      year: 2026,
      expect: CONTESTS,
      quote: ELECTIONS,
    })),
    // The executive officers are not on the 2026 ballot.
    { id: 'wv-2026-governor-contests', office: GOVERNOR, year: 2026, expect: [], quote: RACES },
  ],
  cases: [
    ...OFFICES.map(([name, office]) => primary(name, office)),
    ...OFFICES.map(([name, office]) => noParty(name, office)),
    ...OFFICES.map(([name, office]) => writeIn(name, office)),
  ],
};
