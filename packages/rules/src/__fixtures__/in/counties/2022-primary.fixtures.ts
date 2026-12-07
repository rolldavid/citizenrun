// The Election Division's 2022 calendar: the May 3, 2022 primary, the first day to file a
// declaration of candidacy for a local office (January 5) and the noon deadline (February 4, the
// eighty-eighth day before the primary). One party-primary case per county office type.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, electedYear } from './calendars.ts';
import { COUNTY_BOARD_OFFICES, SHERIFF } from './offices.ts';

const FIRST_DAY =
  'WEDNESDAY, JANUARY 5, 2022 CAN First day an individual may file a declaration of candidacy with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for nomination as a major party candidate to a local office (other than a judicial office) at the 2022 primary election.';
const DEADLINE =
  'FRIDAY, FEBRUARY 4, 2022 CAN DEADLINE, by noon, for major party candidate for all local offices (except for judicial office) to file a declaration of candidacy with the county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for the 2022 primary election.';
const ELECTION_DAYS =
  'TUESDAY, MAY 3, 2022 PRIMARY ELECTION DAY TUESDAY, NOVEMBER 8, 2022 GENERAL ELECTION DAY (IC 3-10-2-1)';

export const fixture: RulesFixture = {
  state: 'IN',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'in-2022-county-sheriff-contests',
      office: SHERIFF,
      year: 2022,
      expect: electedYear('2022-05-03', '2022-11-08'),
      quote: ELECTION_DAYS,
    },
  ],
  cases: COUNTY_BOARD_OFFICES.map((office) => ({
    id: `in-2022-county-primary-${office.templateKey}`,
    office,
    contest: { date: '2022-05-03', kind: 'primary', party: 'republican' } as const,
    expect: [
      { track: 'party_primary', opensOn: '2022-01-05', closesOn: '2022-02-04', closesTime: '12:00' },
    ],
    quote: `${FIRST_DAY} ${DEADLINE}`,
  })),
};
