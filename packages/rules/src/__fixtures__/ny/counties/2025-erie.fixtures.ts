// One of New York's counties family fixtures (PIPE-rules-fixtures): the dates the county board
// of elections published, each quoted from its calendar.
// The Erie County Board of Elections' 2025 calendar: Erie County's district attorney.
import type { RulesFixture } from '../../../types.ts';
import {
  DESIG_2025,
  ERIE_2025,
  INDEP_2025,
  OTB_2025,
} from './calendars.ts';
import { ERIE_DISTRICT_ATTORNEY } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: ERIE_2025,
  contests: [
  ],
  cases: [
    {
      id: 'ny-2025-erie-district-attorney-party-primary',
      office: ERIE_DISTRICT_ATTORNEY,
      contest: { date: '2025-06-24', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2025-02-25',
          opensOn: '2025-03-31',
          closesOn: '2025-04-03',
          petitionDue: '2025-04-03',
          closesTime: null,
          withdrawalDeadline: '2025-04-07',
        },
      ],
      quote: DESIG_2025,
    },
    {
      id: 'ny-2025-erie-district-attorney-opportunity-to-ballot',
      office: ERIE_DISTRICT_ATTORNEY,
      contest: { date: '2025-06-24', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'write_in',
          petitionOpens: '2025-03-18',
          opensOn: null,
          closesOn: '2025-04-10',
          petitionDue: '2025-04-10',
          closesTime: null,
        },
      ],
      quote: OTB_2025,
    },
    {
      id: 'ny-2025-erie-district-attorney-independent',
      office: ERIE_DISTRICT_ATTORNEY,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: '2025-04-15',
          opensOn: '2025-05-20',
          closesOn: '2025-05-27',
          petitionDue: '2025-05-27',
          closesTime: null,
          withdrawalDeadline: '2025-05-30',
        },
      ],
      quote: INDEP_2025,
    },
  ],
};
