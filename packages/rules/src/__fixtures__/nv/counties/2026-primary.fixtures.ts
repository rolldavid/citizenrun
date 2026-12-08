// The county offices' 2026-06-09 primary, as Clark County's 2026 calendar publishes the
// non-judicial filing period and the withdrawal deadline (PIPE-rules-fixtures), for each county
// office elected in 2026. No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, partisanYear, nonpartisanYear } from './calendars.ts';
import { COMMISSION, CLERK, OFFICER_YEAR_PARTISAN, SHERIFF } from './offices.ts';

const FILING =
  '3/2/26 to 3/13/26 Mon to Fri Non-Judicial Candidate Filing (County, City, and State): Period during which non-judicial candidates may file to run for office in 2026. … 3/24/26 Tue Last Day to Withdraw Non-City Candidacy (Non-Judicial)';
const ELECTION_DAYS = '6/9/26 Tue PRIMARY ELECTION DAY … 11/3/26 Tue GENERAL ELECTION DAY';

export const fixture: RulesFixture = {
  state: 'NV',
  source: CALENDAR_2026,
  contests: [
    ...[COMMISSION, CLERK].map((office) => ({
      id: `nv-2026-contests-${office.templateKey}`,
      office,
      year: 2026,
      expect: partisanYear('2026-06-09', '2026-11-03'),
      quote: ELECTION_DAYS,
    })),
    {
      id: 'nv-2026-contests-county-sheriff',
      office: SHERIFF,
      year: 2026,
      expect: nonpartisanYear('2026-06-09', '2026-11-03'),
      quote: ELECTION_DAYS,
    },
  ],
  cases: [
    ...OFFICER_YEAR_PARTISAN.map((office) => ({
      id: `nv-2026-primary-${office.templateKey}`,
      office,
      contest: { date: '2026-06-09', kind: 'primary' as const, party: 'republican' },
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: '2026-03-02',
          closesOn: '2026-03-13',
          withdrawalDeadline: '2026-03-24',
        },
      ],
      quote: FILING,
    })),
    {
      id: 'nv-2026-primary-county-sheriff',
      office: SHERIFF,
      contest: { date: '2026-06-09', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-03-02',
          closesOn: '2026-03-13',
          withdrawalDeadline: '2026-03-24',
        },
      ],
      quote: FILING,
    },
  ],
};
