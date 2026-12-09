// The Division of Elections' 2023 May Municipal Non-Partisan Election Timeline: the regular
// municipal election and the petition deadline (N.J.S.A. 40:45-7, 40:45-8).
import type { RulesFixture } from '../../../types.ts';
import { mayFixtureParts } from './offices.ts';

const parts = mayFixtureParts(
  2023,
  { election: '2023-05-09', due: '2023-03-06' },
  {
    election: 'May 9 Municipal Non-Partisan Elections (second Tuesday in May)',
    petitions:
      'March 6 – 4 p.m. Nomination Petition Filing Deadline for Municipal Non-Partisan Elections (On or before 64th day prior to election) N.J.S.A. 40:45-8',
  },
);

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2023 May Municipal Non-Partisan Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2023-chron-municipal-non-partisan.pdf',
    retrievedOn: '2026-12-09',
    sha256: 'e2017811a75341e0a516737319b44b79c95fa8eff7e5a4015aeb8b59eb24ffe8',
  },
  contests: parts.contests,
  cases: parts.cases,
};
