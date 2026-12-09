// The City of Scottsdale's 2026 candidate handbook (updated February 2026): three council seats at
// the primary of July 21 and the general of November 3, nomination papers and petitions filed with
// the City Clerk by 5:00 p.m. on Monday, March 23 (16-311(B)), and the write-in nomination paper by
// 5:00 p.m. on Friday, May 22 (60 days before the primary, 16-312).
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES, evenYearContests } from './offices.ts';

const PRIMARY = { date: '2026-07-21', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'City of Scottsdale: 2026 Primary and General Elections, candidate handbook',
    url: 'https://www.scottsdaleaz.gov/docs/default-source/scottsdaleaz/elections/candidate-handbook.pdf?sfvrsn=ac3e4cc7_1',
    retrievedOn: '2026-12-08',
    sha256: '98b031331856667682eda637240e2038d973505b0048a4dd6d6ab4be277abb47',
  },
  contests: [
    {
      id: 'az-2026-muni-scottsdale-council-contests',
      office: MUNICIPAL_OFFICES.scottsdaleCouncil,
      year: 2026,
      expect: evenYearContests('2026-07-21', '2026-11-03'),
      quote:
        'For the July 21, 2026 Primary Election, the candidate or candidate’s representative must file the candidate’s statement with the City Clerk … For the November 3, 2026 General Election, the deadline for filing updated candidate statements',
    },
  ],
  cases: [
    {
      id: 'az-2026-muni-nomination-scottsdale-council',
      office: MUNICIPAL_OFFICES.scottsdaleCouncil,
      contest: PRIMARY,
      expect: [{ track: 'nonpartisan', closesOn: '2026-03-23', closesTime: '17:00' }],
      quote:
        'The earliest date petitions may be filed is Monday, February 23, 2026. The deadline for filing petitions and nominating papers is 5:00 p.m., Monday, March 23, 2026.',
    },
    {
      id: 'az-2026-muni-write-in-scottsdale-council',
      office: MUNICIPAL_OFFICES.scottsdaleCouncil,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2026-05-22', closesTime: '17:00' }],
      quote:
        'not later than 5:00 p.m., Friday, May 22, 2026 (60 days prior to the Primary Election).',
    },
  ],
};
