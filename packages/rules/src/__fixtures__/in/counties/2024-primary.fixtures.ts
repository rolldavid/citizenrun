// The Election Division's 2024 calendar: the May 7, 2024 primary, the first day to file a
// declaration of candidacy for a local office (January 10) and the noon deadline (February 9).
// One party-primary case per county office type.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, electedYear } from './calendars.ts';
import { COUNTY_BOARD_OFFICES, SHERIFF } from './offices.ts';

const FIRST_DAY =
  'WEDNESDAY, JANUARY 10, 2024 CAN First day an individual may file a declaration of candidacy with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for nomination as a major party candidate to a local office (other than a judicial office) at the 2024 primary election.';
const DEADLINE =
  'FRIDAY, FEBRUARY 9, 2024 CAN DEADLINE, by noon, for major party candidate for all local offices (except for judicial office) to file a declaration of candidacy with the county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for the 2024 primary election.';
const ELECTION_DAYS =
  'TUESDAY, MAY 7, 2024 PRIMARY ELECTION DAY GENERAL ELECTION DAY TUESDAY, NOVEMBER 5, 2024 (IC 3-10-2-1)';

export const fixture: RulesFixture = {
  state: 'IN',
  source: CALENDAR_2024,
  contests: [
    {
      // A sheriff's 2024 contests: the part's even-year schedule gives them, and the template's
      // stagger group (2026, every fourth year) keeps only the sheriffs' years in expansion.
      id: 'in-2024-county-general-schedule',
      office: SHERIFF,
      year: 2024,
      expect: electedYear('2024-05-07', '2024-11-05'),
      quote: ELECTION_DAYS,
    },
  ],
  cases: COUNTY_BOARD_OFFICES.map((office) => ({
    id: `in-2024-county-primary-${office.templateKey}`,
    office,
    contest: { date: '2024-05-07', kind: 'primary', party: 'democratic' } as const,
    expect: [
      { track: 'party_primary', opensOn: '2024-01-10', closesOn: '2024-02-09', closesTime: '12:00' },
    ],
    quote: `${FIRST_DAY} ${DEADLINE}`,
  })),
};
