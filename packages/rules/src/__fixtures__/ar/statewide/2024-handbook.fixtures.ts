import type { RulesFixture } from '../../../types.ts';
import {
  GOVERNOR,
  REPRESENTATIVE,
  SENATOR_A,
  SENATOR_B,
  US_REPRESENTATIVE,
  filerCases,
  officeLabel,
  partisanContests,
} from './offices.ts';

// The State Board of Election Commissioners' 2024 handbook.
const DATES =
  'March 5, 2024 Preferential Primary Election and Nonpartisan General Election April 2, 2024 General Primary (Runoff) Election … November 5, 2024 General Election and Nonpartisan General Runoff Election';
const SENATE =
  'State Senate Districts up for Election in 2024: Eighteen (18) State Senate positions will be on the 2024 ballot.';
const PARTY =
  'The filing period for a political party candidate to be on the ballot in the March 5, 2024 Preferential Primary Election begins at noon on November 6, 2023 and ends at noon on November 14, 2023.';
const INDEPENDENT =
  'An independent candidate for state, federal (except president), district, township and county office seeking election at the November 5, 2024 General Election may circulate a petition no earlier than February 1, 2024. The candidate must file a political practices pledge, affidavit of eligibility, and notice of candidacy during regular office hours between noon on November 6, 2023, and noon on November 14, 2023 The candidate must file a petition and a signature collection affidavit by 12:00 noon on May 1, 2024.';

const CONTESTS = partisanContests('2024-03-05', '2024-04-02', '2024-11-05');
const OFFICES = [SENATOR_B, REPRESENTATIVE, US_REPRESENTATIVE];

export const fixture: RulesFixture = {
  state: 'AR',
  source: {
    title: 'Running for Public Office, 2024 Edition (State Board of Election Commissioners)',
    url: 'https://sbec.arkansas.gov/wp-content/uploads/2024_Running_for_Public_Office_for_UALR_8-23-23.pdf',
    retrievedOn: '2026-12-10',
    sha256: '1a439f56c5e7648ab78169e364a1cdb8a52a5eb9031e86ec1a9eb516ebbdc2a3',
  },
  contests: [
    ...OFFICES.map((office) => ({
      id: `ar-2024-${officeLabel(office)}-contests`,
      office,
      year: 2024,
      expect: CONTESTS,
      quote: office === SENATOR_B ? `${DATES} … ${SENATE}` : DATES,
    })),
    // The seventeen districts of group A and the constitutional officers are not on the ballot.
    {
      id: 'ar-2024-state-senate-a-contests',
      office: SENATOR_A,
      year: 2024,
      expect: [],
      quote: SENATE,
    },
    { id: 'ar-2024-governor-contests', office: GOVERNOR, year: 2024, expect: [], quote: DATES },
  ],
  cases: filerCases({
    year: 2024,
    offices: OFFICES,
    primary: { date: '2024-03-05', kind: 'primary', party: 'democratic' },
    general: { date: '2024-11-05', kind: 'general', party: null },
    party: {
      track: 'party_primary',
      opensOn: '2023-11-06',
      closesOn: '2023-11-14',
      closesTime: '12:00',
    },
    independent: {
      track: 'independent',
      opensOn: '2023-11-06',
      closesOn: '2023-11-14',
      closesTime: '12:00',
      petitionOpens: '2024-02-01',
      petitionDue: '2024-05-01',
    },
    partyQuote: PARTY,
    independentQuote: INDEPENDENT,
  }),
};
