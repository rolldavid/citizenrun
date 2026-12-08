// The county offices' May 21, 2024 primary, as the Secretary of State's 2024 calendar publishes the
// declaration of candidacy filing period, the write-in deadline and the partisan withdrawal
// deadline (PIPE-rules-fixtures), for each county office elected in 2024. No date of the year
// moved. The calendar states no closing hour for the period.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, PARTIES_2024, electedYear } from './calendars.ts';
import { COMMISSION, PRESIDENTIAL_YEAR_OFFICES, SHERIFF } from './offices.ts';

const QUOTE =
  'Mar. 4 – 15 Declaration of Candidacy Filing Period for the Primary Election. … Mar. 22 Last Day for Write-In Candidates to File Declarations of Intent for the Primary Election. … Mar. 29 Last Day for Partisan Candidates to Withdraw from the Primary Election.';
const ELECTION_DAYS = 'May 21 PRIMARY ELECTION DAY. … Nov. 5 GENERAL ELECTION DAY.';

export const fixture: RulesFixture = {
  state: 'ID',
  source: CALENDAR_2024,
  contests: [COMMISSION, SHERIFF].map((office) => ({
    id: `id-2024-contests-${office.templateKey}`,
    office,
    year: 2024,
    expect: electedYear('2024-05-21', '2024-11-05', PARTIES_2024),
    quote: ELECTION_DAYS,
  })),
  cases: PRESIDENTIAL_YEAR_OFFICES.map((office) => ({
    id: `id-2024-primary-${office.templateKey}`,
    office,
    contest: { date: '2024-05-21', kind: 'primary', party: 'republican' },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2024-03-04',
        closesOn: '2024-03-15',
        withdrawalDeadline: '2024-03-29',
      },
      { track: 'write_in', closesOn: '2024-03-22' },
    ],
    quote: QUOTE,
  })),
};
