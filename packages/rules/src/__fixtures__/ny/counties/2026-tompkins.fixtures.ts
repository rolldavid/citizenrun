// One of New York's counties family fixtures (PIPE-rules-fixtures): the dates the county board
// of elections published, each quoted from its calendar.
// The Tompkins County Board of Elections' 2026 calendar: Tompkins County's sheriff, whose office it
// lists among the offices to be filled at the 2026 general election.
import type { RulesFixture } from '../../../types.ts';
import {
  TOMPKINS_2026,
  TOMPKINS_DAYS_2026,
  TOMPKINS_DESIG_2026,
  TOMPKINS_INDEP_2026,
  TOMPKINS_OTB_2026,
  electionYear,
} from './calendars.ts';
import { TOMPKINS_SHERIFF } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: TOMPKINS_2026,
  contests: [
    {
      id: 'ny-2026-tompkins-sheriff-contests',
      office: TOMPKINS_SHERIFF,
      year: 2026,
      expect: electionYear('2026-06-23', '2026-11-03'),
      quote: TOMPKINS_DAYS_2026,
    },
  ],
  cases: [
    {
      id: 'ny-2026-tompkins-sheriff-party-primary',
      office: TOMPKINS_SHERIFF,
      contest: { date: '2026-06-23', kind: 'primary', party: 'democratic' },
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
      quote: TOMPKINS_DESIG_2026,
    },
    {
      id: 'ny-2026-tompkins-sheriff-opportunity-to-ballot',
      office: TOMPKINS_SHERIFF,
      contest: { date: '2026-06-23', kind: 'primary', party: 'republican' },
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
      quote: TOMPKINS_OTB_2026,
    },
    {
      id: 'ny-2026-tompkins-sheriff-independent',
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
      quote: TOMPKINS_INDEP_2026,
    },
  ],
};
