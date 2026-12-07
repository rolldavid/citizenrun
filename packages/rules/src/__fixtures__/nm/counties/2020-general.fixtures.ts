// The November 3, 2020 general election's filing day for independent and write-in candidates, the
// twenty-third day after the June 2 primary, as the 2020 Primary Election Candidate Information
// Guide publishes it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SANTA_FE_GUIDE_2020 } from './calendars.ts';
import { COUNTY_OFFICES, FIRST_DISTRICT_ATTORNEY } from './offices.ts';

const GENERAL = { date: '2020-11-03', kind: 'general', party: null } as const;

const QUOTE =
  'June 25, 2020 - INDEPENDENT CANDIDATE, MINOR PARTY CANDIDATE, JUDICIAL RETENTION CANDIDATE AND GENERAL ELECTION WRITE-IN CANDIDATE • Independent candidates for office shall file declarations of candidacy and nominating petitions, if required, with the proper filing officer between 9:00 a.m. and ending at 5:00 p.m. NMSA 1978, § 1-8-52(A). • Declarations of intent to be a write-in candidate for the general election shall file the declaration of intent between 9:00 a.m. and ending at 5:00 p.m. on the twenty-third (23) day following the primary election. NMSA 1978, § 1-8-66(A).';

export const fixture: RulesFixture = {
  state: 'NM',
  source: SANTA_FE_GUIDE_2020,
  contests: [],
  cases: [...COUNTY_OFFICES, FIRST_DISTRICT_ATTORNEY].map((office) => ({
    id: `nm-2020-general-${office.templateKey}`,
    office,
    contest: GENERAL,
    expect: [
      { track: 'independent', opensOn: '2020-06-25', closesOn: '2020-06-25', closesTime: '17:00' },
      { track: 'write_in', opensOn: '2020-06-25', closesOn: '2020-06-25', closesTime: '17:00' },
    ],
    quote: QUOTE,
  })),
};
