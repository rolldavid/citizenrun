// The Division of Elections' 2024 May Municipal Non-Partisan Election Timeline: the regular
// municipal election and the petition deadline (N.J.S.A. 40:45-7, 40:45-8).
import type { RulesFixture } from '../../../types.ts';
import { mayFixtureParts } from './offices.ts';

const parts = mayFixtureParts(
  2024,
  { election: '2024-05-14', due: '2024-02-29' },
  {
    election: 'May 14 Municipal Non-Partisan Elections (second Tuesday in May)',
    petitions:
      'February 29 – 4 p.m. Nomination Petition Filing Deadline for Municipal Non-Partisan Elections (On or before 75th day prior to election) N.J.S.A. 40:45-8',
  },
);

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2024 May Municipal Non-Partisan Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2024-chron-municipal-non-partisan.pdf',
    retrievedOn: '2026-12-09',
    sha256: '06854ea5e09fcb85f4e2edbe713619b0802d5dd6a3767899704aad6748dabc11',
  },
  contests: parts.contests,
  cases: parts.cases,
};
