// One of New York's counties family fixtures (PIPE-rules-fixtures): the dates the county board
// of elections published, each quoted from its calendar.
// The Erie County Board of Elections' 2023 calendar: Erie County's district attorney.
import type { RulesFixture } from '../../../types.ts';
import {
  DESIG_2023,
  ERIE_2023,
  INDEP_2023,
  OTB_2023,
} from './calendars.ts';
import { ERIE_DISTRICT_ATTORNEY } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: ERIE_2023,
  contests: [
  ],
  cases: [
    {
      id: 'ny-2023-erie-district-attorney-party-primary',
      office: ERIE_DISTRICT_ATTORNEY,
      contest: { date: '2023-06-27', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2023-02-28',
          opensOn: '2023-04-03',
          closesOn: '2023-04-06',
          petitionDue: '2023-04-06',
          closesTime: null,
          withdrawalDeadline: '2023-04-10',
        },
      ],
      quote: DESIG_2023,
    },
    {
      id: 'ny-2023-erie-district-attorney-opportunity-to-ballot',
      office: ERIE_DISTRICT_ATTORNEY,
      contest: { date: '2023-06-27', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'write_in',
          petitionOpens: '2023-03-21',
          opensOn: null,
          closesOn: '2023-04-13',
          petitionDue: '2023-04-13',
          closesTime: null,
        },
      ],
      quote: OTB_2023,
    },
    {
      id: 'ny-2023-erie-district-attorney-independent',
      office: ERIE_DISTRICT_ATTORNEY,
      contest: { date: '2023-11-07', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: '2023-04-18',
          opensOn: '2023-05-23',
          closesOn: '2023-05-30',
          petitionDue: '2023-05-30',
          closesTime: null,
          withdrawalDeadline: '2023-06-02',
        },
      ],
      quote: INDEP_2023,
    },
  ],
};
