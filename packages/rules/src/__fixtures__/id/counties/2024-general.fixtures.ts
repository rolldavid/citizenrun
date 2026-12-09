// The county offices' November 5, 2024 general election, as the Secretary of State's 2024 calendar
// publishes the declaration of candidacy filing period (whose sections include 34-708, the
// independent candidates') and the general election's write-in deadline (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { PRESIDENTIAL_YEAR_OFFICES } from './offices.ts';

const QUOTE =
  'Mar. 4 – 15 Declaration of Candidacy Filing Period for the Primary Election. [§§34-704, 34-705, 34-708, 34-708A, and 34-1404, Idaho Code] … Sept. 6 Last Day for Write-In Candidates to File a Declaration of Intent for the General Election.';

export const fixture: RulesFixture = {
  state: 'ID',
  source: CALENDAR_2024,
  contests: [],
  cases: PRESIDENTIAL_YEAR_OFFICES.map((office) => ({
    id: `id-2024-general-${office.templateKey}`,
    office,
    contest: { date: '2024-11-05', kind: 'general', party: null },
    expect: [
      { track: 'independent', opensOn: '2024-03-04', closesOn: '2024-03-15' },
      { track: 'write_in', closesOn: '2024-09-06' },
    ],
    quote: QUOTE,
  })),
};
