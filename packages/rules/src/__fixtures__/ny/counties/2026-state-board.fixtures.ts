// One of New York's counties family fixtures (PIPE-rules-fixtures): the dates the State Board of
// Elections' 2026 Political Calendar publishes for every county board, each quoted from it, on
// Tompkins County's sheriff, elected in 2026.
import type { RulesFixture } from '../../../types.ts';
import { SB_2026, STATE_BOARD_2026 } from '../state-board-calendars.ts';
import { electionYear } from './calendars.ts';
import { TOMPKINS_SHERIFF } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: STATE_BOARD_2026,
  contests: [
    {
      id: 'ny-2026-state-board-tompkins-sheriff-contests',
      office: TOMPKINS_SHERIFF,
      year: 2026,
      expect: electionYear('2026-06-23', '2026-11-03'),
      quote: SB_2026.elections,
    },
  ],
  cases: [
    {
      id: 'ny-2026-state-board-tompkins-sheriff-party-primary',
      office: TOMPKINS_SHERIFF,
      contest: { date: '2026-06-23', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2026-02-24',
          opensOn: '2026-03-30',
          closesOn: '2026-04-06',
          petitionDue: '2026-04-06',
          closesTime: null,
          withdrawalDeadline: '2026-04-10',
        },
      ],
      quote: `${SB_2026.elections} … ${SB_2026.designating} … ${SB_2026.declined}`,
    },
    {
      id: 'ny-2026-state-board-tompkins-sheriff-opportunity-to-ballot',
      office: TOMPKINS_SHERIFF,
      contest: { date: '2026-06-23', kind: 'primary', party: 'conservative' },
      expect: [
        {
          track: 'write_in',
          petitionOpens: '2026-03-21',
          opensOn: null,
          closesOn: '2026-04-09',
          petitionDue: '2026-04-09',
          closesTime: null,
        },
      ],
      quote: SB_2026.otb,
    },
    {
      id: 'ny-2026-state-board-tompkins-sheriff-independent',
      office: TOMPKINS_SHERIFF,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: '2026-04-14',
          opensOn: '2026-05-19',
          closesOn: '2026-05-26',
          petitionDue: '2026-05-26',
          closesTime: null,
          withdrawalDeadline: '2026-05-29',
        },
      ],
      quote: `${SB_2026.general} … ${SB_2026.independent}`,
    },
  ],
};
