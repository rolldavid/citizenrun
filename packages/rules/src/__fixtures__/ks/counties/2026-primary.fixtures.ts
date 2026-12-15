// The 2026 elections of Saline County's commissioners, as the county election officer's 2026
// election information publishes them (PIPE-rules-fixtures). No county officer is elected in 2026.
import type { RulesFixture } from '../../../types.ts';
import { SALINE_2026, electedYear } from './calendars.ts';
import { SALINE_COMMISSIONER } from './offices.ts';

const DATES =
  'PRIMARY ELECTION– Tuesday, August 4 Party Change Deadline for the Primary – June 1st at Noon GENERAL ELECTION – Tuesday, November 3';
const DEADLINES =
  'Local Candidate Filing Deadlines Noon, Monday, June 1 (also deadline to withdraw) Independent Nominations: Noon, Monday August 3';

export const fixture: RulesFixture = {
  state: 'KS',
  source: SALINE_2026,
  contests: [
    {
      id: 'ks-2026-county-commission-contests',
      office: SALINE_COMMISSIONER,
      year: 2026,
      expect: electedYear('2026-08-04', '2026-11-03'),
      quote: DATES,
    },
  ],
  cases: [
    {
      id: 'ks-2026-county-commission-primary',
      office: SALINE_COMMISSIONER,
      contest: { date: '2026-08-04', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-06-01',
          closesTime: '12:00',
          petitionDue: '2026-06-01',
          withdrawalDeadline: '2026-06-01',
        },
      ],
      quote: DEADLINES,
    },
    {
      id: 'ks-2026-county-commission-general',
      office: SALINE_COMMISSIONER,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-08-03',
          closesTime: '12:00',
          petitionDue: '2026-08-03',
        },
      ],
      quote: DEADLINES,
    },
  ],
};
