// One of New York's counties family fixtures (PIPE-rules-fixtures): the dates the county board
// of elections published, each quoted from its calendar.
// The Erie County Board of Elections' 2026 calendar: Erie County's district attorney.
import type { RulesFixture } from '../../../types.ts';
import {
  DESIG_2026,
  ERIE_2026,
  INDEP_2026,
  OTB_2026,
} from './calendars.ts';
import { ERIE_DISTRICT_ATTORNEY } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: ERIE_2026,
  contests: [
  ],
  cases: [
    {
      id: 'ny-2026-erie-district-attorney-party-primary',
      office: ERIE_DISTRICT_ATTORNEY,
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
      quote: DESIG_2026,
    },
    {
      id: 'ny-2026-erie-district-attorney-opportunity-to-ballot',
      office: ERIE_DISTRICT_ATTORNEY,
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
      quote: OTB_2026,
    },
    {
      id: 'ny-2026-erie-district-attorney-independent',
      office: ERIE_DISTRICT_ATTORNEY,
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
      quote: INDEP_2026,
    },
  ],
};
