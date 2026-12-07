// The county offices' June 2, 2026 primary, as the Secretary of State's 2026 calendar publishes the
// candidate filing period, the withdrawal deadline and the primary's write-in deadline
// (PIPE-rules-fixtures), for one office of each county office type. No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, PARTIES_2026, electedYear } from './calendars.ts';
import { COMMISSION, COUNTY_OFFICES } from './offices.ts';

const QUOTE =
  'Tuesday, February 17 Candidate filing opens – 8:00 a.m. No sooner than 105 days before the election … Wednesday, March 4 Candidate filing closes – 5:00 p.m. DEADLINE. Candidate filing closes for write-in candidates for the primary – 5:00 p.m. DEADLINE. Last day for candidates to withdraw from the primary election – 5:00 p.m. Deadline.';

export const fixture: RulesFixture = {
  state: 'MT',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'mt-2026-county-commission-contests',
      office: COMMISSION,
      year: 2026,
      expect: electedYear('2026-06-02', '2026-11-03', PARTIES_2026),
      quote:
        'Tuesday, June 2 PRIMARY ELECTION First Tuesday after the first Monday in June 13-1-107 … Tuesday, November 3 GENERAL ELECTION First Tuesday after the first Monday in November 13-1-104(2)',
    },
  ],
  cases: COUNTY_OFFICES.map((office) => ({
    id: `mt-2026-primary-${office.templateKey}`,
    office,
    contest: { date: '2026-06-02', kind: 'primary', party: 'republican' },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2026-02-17',
        closesOn: '2026-03-04',
        closesTime: '17:00',
        withdrawalDeadline: '2026-03-04',
      },
      { track: 'write_in', closesOn: '2026-03-04', closesTime: '17:00' },
    ],
    quote: QUOTE,
  })),
};
