// The November 5, 2024 general election's filing day for unaffiliated and write-in candidates, the
// twenty-third day after the June 4 primary, as Santa Fe County's 2024 General Election
// Proclamation publishes it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SANTA_FE_PROCLAMATION_2024 } from './calendars.ts';
import { COUNTY_OFFICES, FIRST_DISTRICT_ATTORNEY } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

const INDEPENDENT = {
  track: 'independent',
  opensOn: '2024-06-27',
  closesOn: '2024-06-27',
  closesTime: '17:00',
} as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: SANTA_FE_PROCLAMATION_2024,
  contests: [],
  cases: [
    ...COUNTY_OFFICES.map((office) => ({
      id: `nm-2024-general-${office.templateKey}`,
      office,
      contest: GENERAL,
      expect: [INDEPENDENT],
      quote:
        'Declarations of candidacy and filing fees or nominating petitions for qualified minor party and unaffiliated candidates for all other elective county offices, shall be filed in the office of the Santa Fe County Clerk, on Thursday, June 27, 2024, between the hours of 9:00 a.m. and 5:00 p.m.',
    })),
    {
      id: 'nm-2024-general-district-attorney-1',
      office: FIRST_DISTRICT_ATTORNEY,
      contest: GENERAL,
      expect: [
        INDEPENDENT,
        { track: 'write_in', opensOn: '2024-06-27', closesOn: '2024-06-27', closesTime: '17:00' },
      ],
      quote:
        'Declarations of candidacy and nominating petitions for qualified minor party and unaffiliated candidates for state representatives, state senators, district judges, metropolitan court judges, magistrate judges, district attorneys, and public education commissioners, shall be filed in the office of the Santa Fe County Clerk, on Thursday, June 27, 2024, between the hours of 9:00 a.m. and 5:00 p.m. | Declarations of intent to be a write-in candidate for state representatives, state senators, district judges, district attorneys, and public education commissioners, shall be filed in the office of the Santa Fe County Clerk, on Thursday, June 27, 2024, between the hours of 9:00 a.m. and 5:00 p.m.',
    },
  ],
};
