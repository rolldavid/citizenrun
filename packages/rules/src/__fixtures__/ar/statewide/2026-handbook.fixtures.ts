import type { RulesFixture } from '../../../types.ts';
import {
  CONSTITUTIONAL_OFFICERS,
  REPRESENTATIVE,
  SENATOR_A,
  SENATOR_B,
  US_REPRESENTATIVE,
  US_SENATOR,
  filerCases,
  officeLabel,
  partisanContests,
} from './offices.ts';
import type { FixtureOffice } from './offices.ts';

// The State Board of Election Commissioners' 2026 handbook ("2025-Running-for-Public-Office").
const DATES =
  '2026 Election Dates March 3, 2026 March 31, 2026 November 3, 2026 December 1, 2026 Preferential Primary (Partisan), Municipal (Partisan) Election; Nonpartisan and Annual School General Election General Primary (Partisan Runoff) Election and Municipal (Partisan) Runoff Election General and Municipal Election; Annual School and Nonpartisan General Runoff Election';
const CONSTITUTIONAL = 'All seven (7) constitutional offices are up for election in 2026.';
const SENATE =
  'State Senate Districts up for Election in 2026: Seventeen (17) State Senate positions will be on the ballot.';
// The eighth day after 3 November 2025 is Veterans Day, Tuesday 11 November: the handbook moves the
// close to Wednesday 12 November (Ark. Code § 7-1-108).
const PARTY =
  'The filing period for a political party candidate to be on the ballot in the March 3, 2026 Preferential Primary Election begins at noon on November 3, 2025 and ends at noon on November 12, 2025*. * A.C.A. §7-1-108 – deadlines falling on a legal holiday and Act 360 & 405 of 2025';
const INDEPENDENT =
  'An independent candidate for state, federal (except president), district, township and county office seeking election at the November 3, 2026 General Election may circulate a petition no earlier than January 31, 2026. The candidate must file a political practices pledge, affidavit of eligibility, and notice of candidacy during regular office hours between noon on November 3, 2025 and noon on November 12, 2025 The candidate must file a petition and a signature collection affidavit by 12:00 noon on May 1, 2026.';

const CONTESTS = partisanContests('2026-03-03', '2026-03-31', '2026-11-03');
const OFFICES: readonly FixtureOffice[] = [
  ...CONSTITUTIONAL_OFFICERS,
  SENATOR_A,
  REPRESENTATIVE,
  US_REPRESENTATIVE,
  US_SENATOR,
];

function quoteFor(office: FixtureOffice): string {
  if (office === SENATOR_A) {
    return `${DATES} … ${SENATE}`;
  }
  return CONSTITUTIONAL_OFFICERS.includes(office) ? `${DATES} … ${CONSTITUTIONAL}` : DATES;
}

export const fixture: RulesFixture = {
  state: 'AR',
  source: {
    title: 'Running for Public Office, 2026 Edition (State Board of Election Commissioners)',
    url: 'https://sbec.arkansas.gov/wp-content/uploads/2025-Running-for-Public-Office-8-13-25-FINAL-small.pdf',
    retrievedOn: '2026-12-10',
    sha256: 'e6f036f74a53686ca948c1455495e89191b5c6ba4072cb7c370cbce52b143d4a',
  },
  contests: [
    ...OFFICES.map((office) => ({
      id: `ar-2026-${officeLabel(office)}-contests`,
      office,
      year: 2026,
      expect: CONTESTS,
      quote: quoteFor(office),
    })),
    // The eighteen districts of group B were elected in 2024 for four years.
    {
      id: 'ar-2026-state-senate-b-contests',
      office: SENATOR_B,
      year: 2026,
      expect: [],
      quote: SENATE,
    },
  ],
  cases: filerCases({
    year: 2026,
    offices: OFFICES,
    primary: { date: '2026-03-03', kind: 'primary', party: 'republican' },
    general: { date: '2026-11-03', kind: 'general', party: null },
    party: {
      track: 'party_primary',
      opensOn: '2025-11-03',
      closesOn: '2025-11-12',
      closesTime: '12:00',
    },
    independent: {
      track: 'independent',
      opensOn: '2025-11-03',
      closesOn: '2025-11-12',
      closesTime: '12:00',
      petitionOpens: '2026-01-31',
      petitionDue: '2026-05-01',
    },
    partyQuote: PARTY,
    independentQuote: INDEPENDENT,
  }),
};
