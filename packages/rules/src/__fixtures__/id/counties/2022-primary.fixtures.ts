// The county offices' May 17, 2022 primary, as the Secretary of State's 2022 calendar publishes
// the county candidate filing period, the partisan withdrawal deadline and the write-in deadline
// (PIPE-rules-fixtures), for each county office elected in 2022. No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, PARTIES_2022, electedYear } from './calendars.ts';
import { CLERK, COMMISSION, GUBERNATORIAL_YEAR_OFFICES } from './offices.ts';

const QUOTE =
  'Feb. 28 County Candidate Filing Begins: Candidates (including independents) who plan to run for county office — during the May 17 and Nov. 8 elections — may begin filing declarations of candidacy with the county clerk. … Mar. 11 County Candidate Filing Deadline: Candidates (for county office; including independents) must file a declaration of candidacy with the county clerk by 5 p.m. — for the May 17 and Nov. 8 elections. … Mar. 25 Partisan Candidate Withdrawal Deadline: Last day partisan candidates can withdraw from the May 17 primary. … Mar. 25 Write-In Candidates: Deadline for partisan and nonpartisan write-in candidates to file a declaration of intent for the May 17 primary.';
const ELECTION_DAYS = 'May 17 Election Day … Nov. 8 Election Day';

export const fixture: RulesFixture = {
  state: 'ID',
  source: CALENDAR_2022,
  contests: [COMMISSION, CLERK].map((office) => ({
    id: `id-2022-contests-${office.templateKey}`,
    office,
    year: 2022,
    expect: electedYear('2022-05-17', '2022-11-08', PARTIES_2022),
    quote: ELECTION_DAYS,
  })),
  cases: GUBERNATORIAL_YEAR_OFFICES.map((office) => ({
    id: `id-2022-primary-${office.templateKey}`,
    office,
    contest: { date: '2022-05-17', kind: 'primary', party: 'republican' },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2022-02-28',
        closesOn: '2022-03-11',
        closesTime: '17:00',
        withdrawalDeadline: '2022-03-25',
      },
      { track: 'write_in', closesOn: '2022-03-25' },
    ],
    quote: QUOTE,
  })),
};
