// The county offices' 2022-11-08 general election, as Clark County's 2022 calendar publishes an
// independent candidate's declaration period and withdrawal deadline (PIPE-rules-fixtures), for
// each partisan county office elected in 2022. The calendar does not print the petition deadline.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { OFFICER_YEAR_PARTISAN } from './offices.ts';

const QUOTE =
  'March 7-18, 2022 For the Clark County Election Dept.: Monday-Friday 8am-5pm (closed Saturday-Sunday) Candidate Filing (Judicial and Non-Judicial): Period during which judicial and non-judicial candidates may file to run for office in 2022. … March 29, 2022 Tuesday, 5pm Last Day to Withdraw or Rescind Withdrawal of Candidacy (Judicial and Non-Judicial)';

export const fixture: RulesFixture = {
  state: 'NV',
  source: CALENDAR_2022,
  contests: [],
  cases: OFFICER_YEAR_PARTISAN.map((office) => ({
    id: `nv-2022-general-${office.templateKey}`,
    office,
    contest: { date: '2022-11-08', kind: 'general' as const, party: null },
    expect: [
      {
        track: 'independent' as const,
        opensOn: '2022-03-07',
        closesOn: '2022-03-18',
        withdrawalDeadline: '2022-03-29',
      },
    ],
    quote: QUOTE,
  })),
};
