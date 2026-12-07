// The Election Division's 2026 calendar: the May 5, 2026 primary, the first day to file a
// declaration of candidacy (January 7) and the noon deadline (February 6), with the county election
// board for a county office and with the Election Division, by noon Indianapolis time, for the
// prosecuting attorney. One party-primary case per county office type.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, electedYear } from './calendars.ts';
import { COUNTY_BOARD_OFFICES, PROSECUTING_ATTORNEY, SHERIFF } from './offices.ts';

const FIRST_DAY =
  'WEDNESDAY, JANUARY 7, 2026 CAN First day an individual may file a declaration of candidacy with a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for nomination as a major party candidate to a local office (other than a judicial office, which is filed with the Indiana Election Division – see above) at the 2026 primary election.';
const DEADLINE =
  'FRIDAY, FEBRUARY 6, 2026 CAN DEADLINE, by noon, for a major party candidate for all local offices (except for judicial office) to file a declaration of candidacy with the county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration for the 2026 primary election.';
const DIVISION =
  'WEDNESDAY, JANUARY 7, 2026 CAN First day an individual may file a declaration of candidacy with the secretary of state as a major party candidate for nomination to a federal office, a state office, a state legislative office, or a judicial office by a major political party at the 2026 primary election. FRIDAY, FEBRUARY 6, 2026 CAN DEADLINE, by noon, Indianapolis time, for a major party candidate for U.S. Representative, state legislative office, judicial office or prosecuting attorney to file a declaration of candidacy with the Indiana Election Division for the 2026 primary election.';
const ELECTION_DAYS =
  'TUESDAY, MAY 5, 2026 PRIMARY ELECTION DAY GENERAL ELECTION DAY TUESDAY, NOVEMBER 3, 2026 (IC 3-10-2-1)';

const PRIMARY = { date: '2026-05-05', kind: 'primary', party: 'republican' } as const;

export const fixture: RulesFixture = {
  state: 'IN',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'in-2026-county-sheriff-contests',
      office: SHERIFF,
      year: 2026,
      expect: electedYear('2026-05-05', '2026-11-03'),
      quote: ELECTION_DAYS,
    },
  ],
  cases: [
    ...COUNTY_BOARD_OFFICES.map((office) => ({
      id: `in-2026-county-primary-${office.templateKey}`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: '2026-01-07',
          closesOn: '2026-02-06',
          closesTime: '12:00',
        },
      ],
      quote: `${FIRST_DAY} ${DEADLINE}`,
    })),
    {
      // Noon Indianapolis time is not a local hour in a Central county, so no hour is given.
      id: 'in-2026-county-primary-prosecuting-attorney',
      office: PROSECUTING_ATTORNEY,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', opensOn: '2026-01-07', closesOn: '2026-02-06', closesTime: null }],
      quote: DIVISION,
    },
  ],
};
