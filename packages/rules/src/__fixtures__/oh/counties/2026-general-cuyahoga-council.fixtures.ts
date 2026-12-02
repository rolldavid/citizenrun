// The Cuyahoga County Council districts chosen at the November 3, 2026 general election, as the
// Cuyahoga County Board of Elections proclaims it on its own host (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { CUYAHOGA_COUNCIL_DISTRICT_10, CUYAHOGA_COUNCIL_DISTRICT_11 } from './offices.ts';

const PROCLAMATION =
  'A General Election will be held on Tuesday, the 3rd day of November, 2026, at the usual places of holding elections in each and every precinct throughout Cuyahoga County or at such places as the Board may designate, for the purpose of choosing the following offices: … Member of Cuyahoga County Council From the 1st, 3rd, 5th 7th, 9th, 11th Districts ONE (1)';

const ELECTED: readonly ContestRef[] = [
  { date: '2026-05-05', kind: 'primary', party: 'democratic' },
  { date: '2026-05-05', kind: 'primary', party: 'republican' },
  { date: '2026-11-03', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: 'Cuyahoga County Board of Elections, Proclamation of Election, November 3, 2026 General Election',
    url: 'https://boe.cuyahogacounty.gov/elections/GetDocumentById/53b0eb13-0993-4ab8-a5bf-01d937930780/',
    retrievedOn: '2026-12-02',
    sha256: '812063da33814db6e17dbdcb928df3bfa421bdf72aa64a92fb3b1b96705ee28d',
  },
  contests: [
    {
      id: 'oh-2026-cuyahoga-council-district-11-general',
      office: CUYAHOGA_COUNCIL_DISTRICT_11,
      year: 2026,
      expect: ELECTED,
      quote: PROCLAMATION,
    },
    {
      id: 'oh-2026-cuyahoga-council-district-10-not-up',
      office: CUYAHOGA_COUNCIL_DISTRICT_10,
      year: 2026,
      expect: [],
      quote: PROCLAMATION,
    },
  ],
  cases: [],
};
