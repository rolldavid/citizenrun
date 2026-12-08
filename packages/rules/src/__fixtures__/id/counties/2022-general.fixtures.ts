// The county offices' November 8, 2022 general election, as the Secretary of State's 2022 calendar
// publishes the independent candidates' filing period (the county candidate filing period, which
// names independents) and the general election's write-in deadline (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { GUBERNATORIAL_YEAR_OFFICES } from './offices.ts';

const QUOTE =
  'Feb. 28 County Candidate Filing Begins: Candidates (including independents) who plan to run for county office — during the May 17 and Nov. 8 elections — may begin filing declarations of candidacy with the county clerk. … Mar. 11 County Candidate Filing Deadline: Candidates (for county office; including independents) must file a declaration of candidacy with the county clerk by 5 p.m. — for the May 17 and Nov. 8 elections. … Sept. 16 Write-In Candidates: Deadline for write-in candidates to file a declaration of intent with the Secretary of State, county clerk, or clerk of the political subdivision, as the case may be — for the Nov. 8 election.';

export const fixture: RulesFixture = {
  state: 'ID',
  source: CALENDAR_2022,
  contests: [],
  cases: GUBERNATORIAL_YEAR_OFFICES.map((office) => ({
    id: `id-2022-general-${office.templateKey}`,
    office,
    contest: { date: '2022-11-08', kind: 'general', party: null },
    expect: [
      { track: 'independent', opensOn: '2022-02-28', closesOn: '2022-03-11', closesTime: '17:00' },
      { track: 'write_in', closesOn: '2022-09-16' },
    ],
    quote: QUOTE,
  })),
};
