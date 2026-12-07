// The 2025 municipal filing and write-in periods as the Flathead County Election Department
// published them for Columbia Falls, Kalispell and Whitefish: the declaration from 105 days to
// 5 p.m. 90 days before the September 9 primary (MCA 13-10-201(7)), and the write-in declaration by
// 5 p.m. on the 90th day before the November 4 general (13-1-403(2)(a)), as Ch. 643, L. 2025 set them.
import type { RulesFixture } from '../../../types.ts';
import { councilCase } from './offices.ts';

const NOTICE =
  'Filing for 2025 municipal positions opened Tuesday, May 27, 2025, at 8 a.m. and closed Wednesday, June 11, 2025, at 5 p.m. Write-in filing for the municipal general election opened Tuesday, July 22, 2025, at 8 a.m. and closed Wednesday, August 6, 2025, at 5 p.m.';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title: 'Flathead County Election Department: Candidate Filing',
    url: 'https://flatheadcounty.gov/department-directory/election/candidate-filling',
    retrievedOn: '2026-12-07',
    sha256: '3d4fd0e8c4c34f43e63327b4470859bad9dfb24aa9ccdc5056be8d57fb828a28',
  },
  contests: [],
  cases: [
    councilCase(
      'mt-2025-muni-declaration-city-council',
      { date: '2025-09-09', kind: 'primary', party: null },
      { track: 'nonpartisan', opensOn: '2025-05-27', closesOn: '2025-06-11', closesTime: '17:00' },
      NOTICE,
    ),
    councilCase(
      'mt-2025-muni-write-in-city-council',
      { date: '2025-11-04', kind: 'general', party: null },
      { track: 'write_in', closesOn: '2025-08-06', closesTime: '17:00' },
      NOTICE,
    ),
  ],
};
