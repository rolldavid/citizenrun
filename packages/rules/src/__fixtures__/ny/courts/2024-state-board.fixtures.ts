// The court contests and filing windows of 2024, as the State Board of Elections' 2024 Political
// Calendar publishes them for every county board (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { SB_2024, STATE_BOARD_2024 } from '../state-board-calendars.ts';
import { ERIE_COUNTY_COURT, SUPREME_COURT_EIGHTH } from './offices.ts';

const CONTESTS = SB_2024.elections;
const CONVENTIONS = SB_2024.conventions;
const DESIGNATING = SB_2024.designating;
const INDEPENDENT = `${SB_2024.general} … ${SB_2024.independent}`;

const PRIMARIES: readonly ContestRef[] = [
  { date: '2024-06-25', kind: 'primary', party: 'democratic' },
  { date: '2024-06-25', kind: 'primary', party: 'republican' },
  { date: '2024-06-25', kind: 'primary', party: 'conservative' },
  { date: '2024-06-25', kind: 'primary', party: 'working_families' },
];
const GENERAL: ContestRef = { date: '2024-11-05', kind: 'general', party: null };

export const fixture: RulesFixture = {
  state: 'NY',
  source: STATE_BOARD_2024,
  contests: [
    {
      id: 'ny-2024-state-board-supreme-court-eighth-contests',
      office: SUPREME_COURT_EIGHTH,
      year: 2024,
      expect: [GENERAL],
      quote: `${CONTESTS} … ${CONVENTIONS}`,
    },
    {
      id: 'ny-2024-state-board-erie-county-court-contests',
      office: ERIE_COUNTY_COURT,
      year: 2024,
      expect: [...PRIMARIES, GENERAL],
      quote: CONTESTS,
    },
  ],
  cases: [
    {
      id: 'ny-2024-state-board-erie-county-court-designating',
      office: ERIE_COUNTY_COURT,
      contest: { date: '2024-06-25', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-04-01',
          petitionOpens: '2024-02-27',
          closesOn: '2024-04-04',
          petitionDue: '2024-04-04',
          withdrawalDeadline: '2024-04-08',
        },
      ],
      quote: DESIGNATING,
    },
    {
      id: 'ny-2024-state-board-erie-county-court-independent',
      office: ERIE_COUNTY_COURT,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2024-05-21',
          petitionOpens: '2024-04-16',
          closesOn: '2024-05-28',
          petitionDue: '2024-05-28',
          withdrawalDeadline: '2024-05-31',
        },
      ],
      quote: INDEPENDENT,
    },
    {
      id: 'ny-2024-state-board-supreme-court-eighth-independent',
      office: SUPREME_COURT_EIGHTH,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2024-05-21',
          petitionOpens: '2024-04-16',
          closesOn: '2024-05-28',
          petitionDue: '2024-05-28',
          withdrawalDeadline: '2024-05-31',
        },
      ],
      quote: INDEPENDENT,
    },
  ],
};
