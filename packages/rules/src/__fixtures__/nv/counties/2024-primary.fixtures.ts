// The county offices' 2024-06-11 primary, as Clark County's 2024 calendar publishes the
// non-judicial filing period and the withdrawal deadline (PIPE-rules-fixtures), for each county
// office elected in 2024. No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, partisanYear } from './calendars.ts';
import { COMMISSION } from './offices.ts';

const FILING =
  '3/4/24 to 3/15/24 8am-5pm (closed Sat.-Sun.) Mon.-Fri. Candidate Filing (Non-Judicial): Period during which non-judicial candidates may file to run for office in 2024. … 3/26/24 Tuesday Last Day to Withdraw or Rescind Withdrawal of Non-Judicial Candidacy';
const ELECTION_DAYS = '6/11/24 7am-7pm Tuesday Primary Election … 11/5/24 7am-7pm Tuesday General Election';

export const fixture: RulesFixture = {
  state: 'NV',
  source: CALENDAR_2024,
  contests: [
    ...[COMMISSION].map((office) => ({
      id: `nv-2024-contests-${office.templateKey}`,
      office,
      year: 2024,
      expect: partisanYear('2024-06-11', '2024-11-05'),
      quote: ELECTION_DAYS,
    })),
  ],
  cases: [
    ...[COMMISSION].map((office) => ({
      id: `nv-2024-primary-${office.templateKey}`,
      office,
      contest: { date: '2024-06-11', kind: 'primary' as const, party: 'republican' },
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: '2024-03-04',
          closesOn: '2024-03-15',
          withdrawalDeadline: '2024-03-26',
        },
      ],
      quote: FILING,
    })),
  ],
};
