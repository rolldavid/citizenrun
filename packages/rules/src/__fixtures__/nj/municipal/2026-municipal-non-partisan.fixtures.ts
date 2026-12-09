// The Division of Elections' 2026 May Municipal Non-Partisan Election Timeline: the regular
// municipal election and the petition deadline (N.J.S.A. 40:45-7, 40:45-8).
import type { RulesFixture } from '../../../types.ts';
import { mayFixtureParts } from './offices.ts';

const parts = mayFixtureParts(
  2026,
  { election: '2026-05-12', due: '2026-02-26' },
  {
    election: 'May 12 Municipal Non-Partisan Elections (second Tuesday in May)',
    petitions:
      'February 26 – 4 p.m. Nomination Petition Filing Deadline for Municipal Non-Partisan Elections (On or before 75th day prior to election) N.J.S.A. 40:45-8',
  },
);

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2026 May Municipal Non-Partisan Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2026-chron-municipal-non-partisan.pdf',
    retrievedOn: '2026-12-09',
    sha256: 'edfc64284e96e2498545fd7ba8e406bf545e3a86406bd40cdb6427f467e04c7e',
  },
  contests: parts.contests,
  cases: parts.cases,
};
