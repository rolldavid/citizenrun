// The Division of Elections' 2025 May Municipal Non-Partisan Election Timeline: the regular
// municipal election and the petition deadline (N.J.S.A. 40:45-7, 40:45-8).
import type { RulesFixture } from '../../../types.ts';
import { mayFixtureParts } from './offices.ts';

const parts = mayFixtureParts(
  2025,
  { election: '2025-05-13', due: '2025-02-27' },
  {
    election: 'May 13 Municipal Non-Partisan Elections (second Tuesday in May)',
    petitions:
      'February 27 – 4 p.m. Nomination Petition Filing Deadline for Municipal Non-Partisan Elections (On or before 75th day prior to election) N.J.S.A. 40:45-8',
  },
);

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2025 May Municipal Non-Partisan Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2025-chron-municipal-non-partisan.pdf',
    retrievedOn: '2026-12-09',
    sha256: '3e934c2761e16347d73bf97fcb878f3cceb49329e543cb585fc5460c7ceb8fc7',
  },
  contests: parts.contests,
  cases: parts.cases,
};
