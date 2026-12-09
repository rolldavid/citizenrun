// The county offices' 2024-11-05 general election, as Clark County's 2024 calendar publishes an
// independent candidate's declaration period, withdrawal deadline and petition deadline
// (PIPE-rules-fixtures), for the county office elected in 2024. No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { COMMISSION } from './offices.ts';

const QUOTE =
  '3/4/24 to 3/15/24 8am-5pm (closed Sat.-Sun.) Mon.-Fri. Candidate Filing (Non-Judicial): Period during which non-judicial candidates may file to run for office in 2024. … 3/26/24 Tuesday Last Day to Withdraw or Rescind Withdrawal of Non-Judicial Candidacy … 6/21/24 (5pm) Friday Deadline for Independent Candidates Petitions Containing Signatures to be Filed';

export const fixture: RulesFixture = {
  state: 'NV',
  source: CALENDAR_2024,
  contests: [],
  cases: [COMMISSION].map((office) => ({
    id: `nv-2024-general-${office.templateKey}`,
    office,
    contest: { date: '2024-11-05', kind: 'general' as const, party: null },
    expect: [
      {
        track: 'independent' as const,
        opensOn: '2024-03-04',
        closesOn: '2024-03-15',
        petitionDue: '2024-06-21',
        withdrawalDeadline: '2024-03-26',
      },
    ],
    quote: QUOTE,
  })),
};
