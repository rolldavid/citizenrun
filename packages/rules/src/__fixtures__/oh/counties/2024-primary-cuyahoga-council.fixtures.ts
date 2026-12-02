// The Cuyahoga County Council districts nominated at the March 19, 2024 primary, as the Cuyahoga
// County Board of Elections proclaims it on its own host (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { CUYAHOGA_COUNCIL_DISTRICT_1, CUYAHOGA_COUNCIL_DISTRICT_2 } from './offices.ts';

const PROCLAMATION =
  'A Primary Election will be held on Tuesday, the 19th day of March, 2024 at the usual places of holding elections in each and every precinct in Cuyahoga County … to nominate party candidates … Democratic … Member of Cuyahoga County Council From the 2nd, 4th, 6th, 8th, 10th Districts. ONE (1) … Republican … Member of Cuyahoga County Council From the 2nd, 4th, 6th, 8th, 10th Districts. ONE (1)';

const ELECTED: readonly ContestRef[] = [
  { date: '2024-03-19', kind: 'primary', party: 'democratic' },
  { date: '2024-03-19', kind: 'primary', party: 'republican' },
  { date: '2024-11-05', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: 'Cuyahoga County Board of Elections, Proclamation of Election, March 19, 2024 Presidential Primary Election',
    url: 'https://boe.cuyahogacounty.gov/elections/GetDocumentById/bf9bc188-7e85-4757-8e1d-ca1307c2e2ad/',
    retrievedOn: '2026-12-02',
    sha256: '5db0a5b663a2a0630f30d5a131f0181b767d1c76ee87daae03c07f634bb9ddcc',
  },
  contests: [
    {
      id: 'oh-2024-cuyahoga-council-district-2-primaries',
      office: CUYAHOGA_COUNCIL_DISTRICT_2,
      year: 2024,
      expect: ELECTED,
      quote: PROCLAMATION,
    },
    {
      id: 'oh-2024-cuyahoga-council-district-1-not-up',
      office: CUYAHOGA_COUNCIL_DISTRICT_1,
      year: 2024,
      expect: [],
      quote: PROCLAMATION,
    },
  ],
  cases: [],
};
