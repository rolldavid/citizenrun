// The county offices' and district attorneys' June 4, 2024 primary, as Santa Fe County's 2024
// General Election Proclamation publishes the filing day and the write-in day
// (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SANTA_FE_PROCLAMATION_2024 } from './calendars.ts';
import { COUNTY_OFFICES, FIRST_DISTRICT_ATTORNEY } from './offices.ts';

const PRIMARY = { date: '2024-06-04', kind: 'primary', party: 'republican' } as const;

const PARTY = {
  track: 'party_primary',
  opensOn: '2024-03-12',
  closesOn: '2024-03-12',
  closesTime: '17:00',
} as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: SANTA_FE_PROCLAMATION_2024,
  contests: [],
  cases: [
    ...COUNTY_OFFICES.map((office) => ({
      id: `nm-2024-primary-${office.templateKey}`,
      office,
      contest: PRIMARY,
      expect: [PARTY],
      quote:
        'Declarations of candidacy and filing fees or nominating petitions for all other elective county offices, shall be filed in the office of the Santa Fe County Clerk, on Tuesday, March 12, 2024, between the hours of 9:00 a.m. and 5:00 p.m.',
    })),
    {
      id: 'nm-2024-primary-district-attorney-1',
      office: FIRST_DISTRICT_ATTORNEY,
      contest: PRIMARY,
      expect: [
        PARTY,
        { track: 'write_in', opensOn: '2024-03-19', closesOn: '2024-03-19', closesTime: '17:00' },
      ],
      quote:
        'Declarations of candidacy and nominating petitions for state representatives, state senators, district judges, metropolitan court judge, magistrate judges, district attorneys, and public education commissioners, shall be filed in the office of the Santa Fe County Clerk, on Tuesday, March 12, 2024, between the hours of 9:00 a.m. and 5:00 p.m. | Declarations of intent to be a write-in candidate for state representatives, state senators, district judges, district attorneys, and public education commissioners, shall be filed in the office of the Santa Fe County Clerk, on Tuesday, March 19, 2024, between the hours of 9:00 a.m. and 5:00 p.m.',
    },
  ],
};
