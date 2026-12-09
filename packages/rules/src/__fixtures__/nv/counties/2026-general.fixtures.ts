// The county offices' 2026-11-03 general election, as Clark County's 2026 calendar publishes an
// independent candidate's declaration period, withdrawal deadline and petition deadline
// (PIPE-rules-fixtures), for each partisan county office elected in 2026. The petition deadline,
// the third Friday in June (June 19, the Juneteenth holiday), moved to Monday, June 22 (NRS
// 293.1275(2)).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { OFFICER_YEAR_PARTISAN } from './offices.ts';

const QUOTE =
  '3/2/26 to 3/13/26 Mon to Fri Non-Judicial Candidate Filing (County, City, and State): Period during which non-judicial candidates may file to run for office in 2026. … 3/24/26 Tue Last Day to Withdraw Non-City Candidacy (Non-Judicial) … 6/22/26 Mon Last Day for Independent Candidate Petition Filing: Last day for filing independent candidate petitions containing signatures. … Because Friday, June 19, is the Juneteenth holiday, the deadline is on the next business day by 5pm.';

export const fixture: RulesFixture = {
  state: 'NV',
  source: CALENDAR_2026,
  contests: [],
  cases: OFFICER_YEAR_PARTISAN.map((office) => ({
    id: `nv-2026-general-${office.templateKey}`,
    office,
    contest: { date: '2026-11-03', kind: 'general' as const, party: null },
    expect: [
      {
        track: 'independent' as const,
        opensOn: '2026-03-02',
        closesOn: '2026-03-13',
        petitionDue: '2026-06-22',
        withdrawalDeadline: '2026-03-24',
      },
    ],
    quote: QUOTE,
  })),
};
