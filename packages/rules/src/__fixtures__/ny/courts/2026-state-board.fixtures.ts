// The court contests and filing windows of 2026, as the State Board of Elections' 2026 Political
// Calendar publishes them for every county board (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { SB_2026, STATE_BOARD_2026 } from '../state-board-calendars.ts';
import { ERIE_COUNTY_COURT, SUPREME_COURT_EIGHTH } from './offices.ts';

const CONTESTS = SB_2026.elections;
const CONVENTIONS = SB_2026.conventions;
const DESIGNATING = `${SB_2026.designating} … ${SB_2026.declined}`;
const INDEPENDENT = `${SB_2026.general} … ${SB_2026.independent}`;

const PRIMARIES: readonly ContestRef[] = [
  { date: '2026-06-23', kind: 'primary', party: 'democratic' },
  { date: '2026-06-23', kind: 'primary', party: 'republican' },
  { date: '2026-06-23', kind: 'primary', party: 'conservative' },
  { date: '2026-06-23', kind: 'primary', party: 'working_families' },
];
const GENERAL: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

export const fixture: RulesFixture = {
  state: 'NY',
  source: STATE_BOARD_2026,
  contests: [
    {
      id: 'ny-2026-state-board-supreme-court-eighth-contests',
      office: SUPREME_COURT_EIGHTH,
      year: 2026,
      expect: [GENERAL],
      quote: `${CONTESTS} … ${CONVENTIONS}`,
    },
    {
      id: 'ny-2026-state-board-erie-county-court-contests',
      office: ERIE_COUNTY_COURT,
      year: 2026,
      expect: [...PRIMARIES, GENERAL],
      quote: CONTESTS,
    },
  ],
  cases: [
    {
      id: 'ny-2026-state-board-erie-county-court-designating',
      office: ERIE_COUNTY_COURT,
      contest: { date: '2026-06-23', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-03-30',
          petitionOpens: '2026-02-24',
          closesOn: '2026-04-06',
          petitionDue: '2026-04-06',
          withdrawalDeadline: '2026-04-10',
        },
      ],
      quote: DESIGNATING,
    },
    {
      id: 'ny-2026-state-board-erie-county-court-independent',
      office: ERIE_COUNTY_COURT,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2026-05-19',
          petitionOpens: '2026-04-14',
          closesOn: '2026-05-26',
          petitionDue: '2026-05-26',
          withdrawalDeadline: '2026-05-29',
        },
      ],
      quote: INDEPENDENT,
    },
    {
      id: 'ny-2026-state-board-supreme-court-eighth-independent',
      office: SUPREME_COURT_EIGHTH,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2026-05-19',
          petitionOpens: '2026-04-14',
          closesOn: '2026-05-26',
          petitionDue: '2026-05-26',
          withdrawalDeadline: '2026-05-29',
        },
      ],
      quote: INDEPENDENT,
    },
  ],
};
