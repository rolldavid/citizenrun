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

// The State Board of Election Commissioners' 2022 handbook, as the Secretary of State publishes it.
const DATES =
  'May 24, 2022 Preferential Primary Election and Nonpartisan General Election June 21, 2022 General Primary (Runoff) Election … November 8, 2022 General Election and Nonpartisan General Runoff Election';
const PARTY =
  'The filing period for a political party candidate to be on the ballot in the May 24, 2022 Preferential Primary Election begins at noon on February 22, 2022 and ends at noon on March 1, 2022.';
// The handbook also says "The candidate must file a petition by May 1, 2022.": a Sunday, which
// Ark. Code § 7-1-108 moves to Monday 2 May, so the case states no petitionDue.
const INDEPENDENT =
  'An independent candidate for state, federal (except president), district, township and county office seeking election at the November 8, 2022 General Election may circulate a petition no earlier than January 31, 2022. The candidate must file a political practices pledge, affidavit of eligibility, and notice of candidacy during regular office hours between noon on February 22, 2022 and noon on March 1, 2022.';

const CONTESTS = partisanContests('2022-05-24', '2022-06-21', '2022-11-08');
const OFFICES = [
  ...CONSTITUTIONAL_OFFICERS,
  SENATOR_A,
  SENATOR_B,
  REPRESENTATIVE,
  US_REPRESENTATIVE,
  US_SENATOR,
];

export const fixture: RulesFixture = {
  state: 'AR',
  source: {
    title: 'Running for Public Office, 2022 Edition (State Board of Election Commissioners)',
    url: 'https://www.sos.arkansas.gov/uploads/2022_Running_for_Public_Office_11-16-21.pdf',
    retrievedOn: '2026-12-10',
    sha256: 'f3f403c92a4d0a8667f590551d29189eb76a876d7b27615d520f84dfe5d7741c',
  },
  contests: OFFICES.map((office) => ({
    id: `ar-2022-${officeLabel(office)}-contests`,
    office,
    year: 2022,
    expect: CONTESTS,
    quote: DATES,
  })),
  cases: filerCases({
    year: 2022,
    offices: OFFICES,
    primary: { date: '2022-05-24', kind: 'primary', party: 'republican' },
    general: { date: '2022-11-08', kind: 'general', party: null },
    party: {
      track: 'party_primary',
      opensOn: '2022-02-22',
      closesOn: '2022-03-01',
      closesTime: '12:00',
    },
    independent: {
      track: 'independent',
      opensOn: '2022-02-22',
      closesOn: '2022-03-01',
      closesTime: '12:00',
      petitionOpens: '2022-01-31',
    },
    partyQuote: PARTY,
    independentQuote: INDEPENDENT,
  }),
};
