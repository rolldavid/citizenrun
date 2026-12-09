// The Division of Elections' 2027 May Municipal Non-Partisan Election Timeline: the regular
// municipal election and the petition deadline (N.J.S.A. 40:45-7, 40:45-8).
import type { RulesFixture } from '../../../types.ts';
import { mayFixtureParts } from './offices.ts';

const parts = mayFixtureParts(
  2027,
  { election: '2027-05-11', due: '2027-02-25' },
  {
    election: 'May 11 Municipal Non-Partisan Elections (second Tuesday in May)',
    petitions:
      'February 25 – 4 p.m. Nomination Petition Filing Deadline for Municipal Non-Partisan Elections (On or before 75th day prior to election) N.J.S.A. 40:45-8',
  },
);

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: 'New Jersey Division of Elections: 2027 May Municipal Non-Partisan Election Timeline',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2027-chron-municipal-non-partisan.pdf',
    retrievedOn: '2026-12-09',
    sha256: 'cf14b17e7d40de02a35b7be7f25a9a88beef18140e0ab59fadc89e10608468db',
  },
  contests: parts.contests,
  cases: parts.cases,
};
