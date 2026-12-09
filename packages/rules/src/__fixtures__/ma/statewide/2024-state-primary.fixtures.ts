// The 2024-09-03 state primary, as the Secretary of the Commonwealth's "How to Run for Office in
// 2024" page publishes its dates, its three recognized parties and the deadlines of party
// candidates (PIPE-rules-fixtures): district and county candidates submit their papers to the local
// election offices by April 30 and file them with the Elections Division by May 28; federal party
// candidates by May 7 and June 4; "Deadlines are at 5 p.m. unless otherwise noted." The page leaves
// withdrawals to the candidate's guide, so the cases state none. No Governor or other
// statewide officer was elected in 2024: the federal offices stand for that column.
import type { RulesFixture } from '../../../types.ts';
import { PAGE_2024 } from './calendars.ts';
import { DISTRICT_OFFICES, FEDERAL_OFFICES, STATE_HOUSE, caseKey } from './offices.ts';

const DATES =
  'State Primary: September 3, 2024 State Election: November 5, 2024 … There are three recognized political parties in Massachusetts: Democratic Party Republican Party Libertarian Party';

const DISTRICT =
  'Deadlines are at 5 p.m. unless otherwise noted. … District & County Candidates … Deadline to submit nomination papers to local election offices | Tuesday, April 30, 2024 … Deadline to submit nomination papers to Elections Division | Tuesday, May 28, 2024';

const FEDERAL =
  'Deadlines are at 5 p.m. unless otherwise noted. … Federal Party Candidates … Deadline to submit nomination papers to local election offices | Tuesday, May 7, 2024 … Deadline to submit nomination papers to Elections Division | Tuesday, June 4, 2024';

const PRIMARY = { date: '2024-09-03', kind: 'primary', party: 'libertarian' } as const;

export const fixture: RulesFixture = {
  state: 'MA',
  source: PAGE_2024,
  contests: [
    {
      id: 'ma-2024-state-house-contests',
      office: STATE_HOUSE,
      year: 2024,
      expect: [
        { date: '2024-09-03', kind: 'primary', party: 'democratic' },
        { date: '2024-09-03', kind: 'primary', party: 'republican' },
        { date: '2024-09-03', kind: 'primary', party: 'libertarian' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: [
    ...DISTRICT_OFFICES.map((office) => ({
      id: `ma-2024-primary-${caseKey(office)}`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary' as const,
          petitionDue: '2024-04-30',
          closesOn: '2024-05-28',
          closesTime: '17:00',
        },
      ],
      quote: DISTRICT,
    })),
    ...FEDERAL_OFFICES.map((office) => ({
      id: `ma-2024-primary-${caseKey(office)}`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary' as const,
          petitionDue: '2024-05-07',
          closesOn: '2024-06-04',
          closesTime: '17:00',
        },
      ],
      quote: FEDERAL,
    })),
  ],
};
