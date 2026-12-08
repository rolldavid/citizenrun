// The county offices' May 19, 2026 primary, as the Secretary of State's 2026 calendar publishes the
// candidate filing period for county offices, the county write-in deadline and the county
// withdrawal deadline (PIPE-rules-fixtures), for each county office elected in 2026. No date of
// the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, PARTIES_2026, electedYear } from './calendars.ts';
import { COMMISSION, GUBERNATORIAL_YEAR_OFFICES, TREASURER } from './offices.ts';

const QUOTE =
  'MAR. 2 – 13 Candidate Filing Period for County Offices, Precinct Committeemen, and Nonpartisan Candidates: Candidates may file declarations of candidacy with the county clerk or the clerk of the political subdivision beginning at 8 a.m. on Monday and must be filed by no later than 5:00 p.m. on the last day of the filing period. … MAR. 20 Write-In Candidate Filing Deadline for County Offices and Precinct Committeemen: Deadline for write-in candidates to file declarations of intent with the county clerks. … MAR. 20 Withdrawal Deadline for County Offices, Precinct Committeemen, and Nonpartisan Offices: Last day to withdraw with the county clerk or the clerk of the political subdivision for the primary election.';
const ELECTION_DAYS = 'MAY 19 Election Day … NOV. 3 Election Day';

export const fixture: RulesFixture = {
  state: 'ID',
  source: CALENDAR_2026,
  contests: [COMMISSION, TREASURER].map((office) => ({
    id: `id-2026-contests-${office.templateKey}`,
    office,
    year: 2026,
    expect: electedYear('2026-05-19', '2026-11-03', PARTIES_2026),
    quote: ELECTION_DAYS,
  })),
  cases: GUBERNATORIAL_YEAR_OFFICES.map((office) => ({
    id: `id-2026-primary-${office.templateKey}`,
    office,
    contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2026-03-02',
        closesOn: '2026-03-13',
        closesTime: '17:00',
        withdrawalDeadline: '2026-03-20',
      },
      { track: 'write_in', closesOn: '2026-03-20' },
    ],
    quote: QUOTE,
  })),
};
