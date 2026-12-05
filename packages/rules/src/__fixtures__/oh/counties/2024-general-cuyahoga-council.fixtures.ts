// The Cuyahoga County Council districts chosen at the November 5, 2024 general election, as the
// Cuyahoga County Board of Elections proclaims it on its own host (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { CUYAHOGA_COUNCIL_DISTRICT_10, CUYAHOGA_COUNCIL_DISTRICT_11 } from './offices.ts';

const PROCLAMATION =
  'A General Election will be held on Tuesday, the 5th day of November, 2024 at the usual places of holding elections in each and every precinct in Cuyahoga County or at such places as the Board may designate, for the purpose of choosing the following offices: … Member of Cuyahoga County Council From the 2nd, 4th, 6th, 8th, 10th Districts. ONE (1)';

const ELECTED: readonly ContestRef[] = [
  { date: '2024-03-19', kind: 'primary', party: 'democratic' },
  { date: '2024-03-19', kind: 'primary', party: 'republican' },
  { date: '2024-11-05', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: 'Cuyahoga County Board of Elections, Proclamation of Election, November 5, 2024 Presidential General Election',
    url: 'https://boe.cuyahogacounty.gov/elections/GetDocumentById/bc7c5990-35eb-4086-8c1e-4575dd3fab47/',
    retrievedOn: '2026-12-02',
    sha256: 'c3a15dd18c28255896dcbec3ca15cc62be2be532ebab6fe81ed62583ff55fc12',
  },
  contests: [
    {
      id: 'oh-2024-cuyahoga-council-district-10-general',
      office: CUYAHOGA_COUNCIL_DISTRICT_10,
      year: 2024,
      expect: ELECTED,
      quote: PROCLAMATION,
    },
    {
      id: 'oh-2024-cuyahoga-council-district-11-not-up',
      office: CUYAHOGA_COUNCIL_DISTRICT_11,
      year: 2024,
      expect: [],
      quote: PROCLAMATION,
    },
  ],
  cases: [],
};
