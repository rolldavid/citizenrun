// The county offices' 2022-06-14 primary, as Clark County's 2022 calendar publishes the
// non-judicial filing period and the withdrawal deadline (PIPE-rules-fixtures), for each county
// office elected in 2022. No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, partisanYear, nonpartisanYear } from './calendars.ts';
import { COMMISSION, CLERK, OFFICER_YEAR_PARTISAN, SHERIFF } from './offices.ts';

const FILING =
  'March 7-18, 2022 For the Clark County Election Dept.: Monday-Friday 8am-5pm (closed Saturday-Sunday) Candidate Filing (Judicial and Non-Judicial): Period during which judicial and non-judicial candidates may file to run for office in 2022. … March 29, 2022 Tuesday, 5pm Last Day to Withdraw or Rescind Withdrawal of Candidacy (Judicial and Non-Judicial)';
const ELECTION_DAYS = 'JUNE 14, 2022, PRIMARY ELECTION (STATE/FEDERAL) … NOVEMBER 8, 2022, GENERAL ELECTION (STATE/FEDERAL)';

export const fixture: RulesFixture = {
  state: 'NV',
  source: CALENDAR_2022,
  contests: [
    ...[COMMISSION, CLERK].map((office) => ({
      id: `nv-2022-contests-${office.templateKey}`,
      office,
      year: 2022,
      expect: partisanYear('2022-06-14', '2022-11-08'),
      quote: ELECTION_DAYS,
    })),
    {
      id: 'nv-2022-contests-county-sheriff',
      office: SHERIFF,
      year: 2022,
      expect: nonpartisanYear('2022-06-14', '2022-11-08'),
      quote: ELECTION_DAYS,
    },
  ],
  cases: [
    ...OFFICER_YEAR_PARTISAN.map((office) => ({
      id: `nv-2022-primary-${office.templateKey}`,
      office,
      contest: { date: '2022-06-14', kind: 'primary' as const, party: 'republican' },
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: '2022-03-07',
          closesOn: '2022-03-18',
          withdrawalDeadline: '2022-03-29',
        },
      ],
      quote: FILING,
    })),
    {
      id: 'nv-2022-primary-county-sheriff',
      office: SHERIFF,
      contest: { date: '2022-06-14', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-03-07',
          closesOn: '2022-03-18',
          withdrawalDeadline: '2022-03-29',
        },
      ],
      quote: FILING,
    },
  ],
};
