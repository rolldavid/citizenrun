// The county offices' November 3, 2026 general election, as the Secretary of State's 2026 calendar
// publishes the county candidate filing period (in which independents file, 34-708(2)) and the
// general election's withdrawal deadline (PIPE-rules-fixtures). The calendar publishes no write-in
// deadline for county offices at the general election.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { GUBERNATORIAL_YEAR_OFFICES } from './offices.ts';

const QUOTE =
  'MAR. 2 – 13 Candidate Filing Period for County Offices, Precinct Committeemen, and Nonpartisan Candidates: Candidates may file declarations of candidacy with the county clerk or the clerk of the political subdivision beginning at 8 a.m. on Monday and must be filed by no later than 5:00 p.m. on the last day of the filing period. … SEP. 4 Candidate Withdrawal Deadline: Last day partisan and nonpartisan candidates can withdraw from the Nov. 3 election.';

export const fixture: RulesFixture = {
  state: 'ID',
  source: CALENDAR_2026,
  contests: [],
  cases: GUBERNATORIAL_YEAR_OFFICES.map((office) => ({
    id: `id-2026-general-${office.templateKey}`,
    office,
    contest: { date: '2026-11-03', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        opensOn: '2026-03-02',
        closesOn: '2026-03-13',
        closesTime: '17:00',
        withdrawalDeadline: '2026-09-04',
      },
    ],
    quote: QUOTE,
  })),
};
