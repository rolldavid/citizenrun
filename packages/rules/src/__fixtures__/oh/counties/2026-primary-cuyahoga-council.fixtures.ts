// The Cuyahoga County Council districts nominated at the May 5, 2026 primary, as the Cuyahoga
// County Board of Elections proclaims it on its own host (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { CUYAHOGA_COUNCIL_DISTRICT_1, CUYAHOGA_COUNCIL_DISTRICT_2 } from './offices.ts';

const PROCLAMATION =
  'A Primary Election will be held on Tuesday, the 5th day of May, 2026 at the usual places of holding elections in each and every precinct in Cuyahoga County … to nominate party candidates … Democratic … Member of Cuyahoga County Council From the 1st, 3rd, 5th 7th, 9th, 11th Districts ONE (1) … Republican … Member of Cuyahoga County Council From the 1st, 3rd, 5th 7th, 9th, 11th Districts ONE (1)';

const ELECTED: readonly ContestRef[] = [
  { date: '2026-05-05', kind: 'primary', party: 'democratic' },
  { date: '2026-05-05', kind: 'primary', party: 'republican' },
  { date: '2026-11-03', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: 'Cuyahoga County Board of Elections, Proclamation of Election, May 5, 2026 Primary Election',
    url: 'https://boe.cuyahogacounty.gov/elections/GetDocumentById/e2bda0a2-4bcf-4f2f-9aa8-0afe52896c67/',
    retrievedOn: '2026-12-02',
    sha256: 'b5364897e9a551706f94b5577b0e42c3bd6dce323a372a97f5b31617f1585a03',
  },
  contests: [
    {
      id: 'oh-2026-cuyahoga-council-district-1-primaries',
      office: CUYAHOGA_COUNCIL_DISTRICT_1,
      year: 2026,
      expect: ELECTED,
      quote: PROCLAMATION,
    },
    {
      id: 'oh-2026-cuyahoga-council-district-2-not-up',
      office: CUYAHOGA_COUNCIL_DISTRICT_2,
      year: 2026,
      expect: [],
      quote: PROCLAMATION,
    },
  ],
  cases: [],
};
