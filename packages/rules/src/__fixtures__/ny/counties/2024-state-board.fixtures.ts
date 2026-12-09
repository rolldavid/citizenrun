// One of New York's counties family fixtures (PIPE-rules-fixtures): the dates the State Board of
// Elections' 2024 Political Calendar publishes for every county board, each quoted from it, on
// Erie County's district attorney, elected in 2024.
import type { RulesFixture } from '../../../types.ts';
import { SB_2024, STATE_BOARD_2024 } from '../state-board-calendars.ts';
import { electionYear } from './calendars.ts';
import { ERIE_DISTRICT_ATTORNEY } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: STATE_BOARD_2024,
  contests: [
    {
      id: 'ny-2024-state-board-erie-district-attorney-contests',
      office: ERIE_DISTRICT_ATTORNEY,
      year: 2024,
      expect: electionYear('2024-06-25', '2024-11-05'),
      quote: SB_2024.elections,
    },
  ],
  cases: [
    {
      id: 'ny-2024-state-board-erie-district-attorney-party-primary',
      office: ERIE_DISTRICT_ATTORNEY,
      contest: { date: '2024-06-25', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2024-02-27',
          opensOn: '2024-04-01',
          closesOn: '2024-04-04',
          petitionDue: '2024-04-04',
          closesTime: null,
          withdrawalDeadline: '2024-04-08',
        },
      ],
      quote: `${SB_2024.elections} … ${SB_2024.designating}`,
    },
    {
      id: 'ny-2024-state-board-erie-district-attorney-opportunity-to-ballot',
      office: ERIE_DISTRICT_ATTORNEY,
      contest: { date: '2024-06-25', kind: 'primary', party: 'conservative' },
      expect: [
        {
          track: 'write_in',
          petitionOpens: '2024-03-19',
          opensOn: null,
          closesOn: '2024-04-11',
          petitionDue: '2024-04-11',
          closesTime: null,
        },
      ],
      quote: SB_2024.otb,
    },
    {
      id: 'ny-2024-state-board-erie-district-attorney-independent',
      office: ERIE_DISTRICT_ATTORNEY,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: '2024-04-16',
          opensOn: '2024-05-21',
          closesOn: '2024-05-28',
          petitionDue: '2024-05-28',
          closesTime: null,
          withdrawalDeadline: '2024-05-31',
        },
      ],
      quote: `${SB_2024.general} … ${SB_2024.independent}`,
    },
  ],
};
