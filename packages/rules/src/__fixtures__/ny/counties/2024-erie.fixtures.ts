// One of New York's counties family fixtures (PIPE-rules-fixtures): the dates the county board
// of elections published, each quoted from its calendar.
// The Erie County Board of Elections' 2024 calendar: Erie County's district attorney.
import type { RulesFixture } from '../../../types.ts';
import {
  DAYS_2024,
  DESIG_2024,
  ERIE_2024,
  INDEP_2024,
  OTB_2024,
  electionYear,
} from './calendars.ts';
import { ERIE_DISTRICT_ATTORNEY } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: ERIE_2024,
  contests: [
    {
      id: 'ny-2024-erie-district-attorney-contests',
      office: ERIE_DISTRICT_ATTORNEY,
      year: 2024,
      expect: electionYear('2024-06-25', '2024-11-05'),
      quote: DAYS_2024,
    },
  ],
  cases: [
    {
      id: 'ny-2024-erie-district-attorney-party-primary',
      office: ERIE_DISTRICT_ATTORNEY,
      contest: { date: '2024-06-25', kind: 'primary', party: 'democratic' },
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
      quote: DESIG_2024,
    },
    {
      id: 'ny-2024-erie-district-attorney-opportunity-to-ballot',
      office: ERIE_DISTRICT_ATTORNEY,
      contest: { date: '2024-06-25', kind: 'primary', party: 'republican' },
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
      quote: OTB_2024,
    },
    {
      id: 'ny-2024-erie-district-attorney-independent',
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
      quote: INDEP_2024,
    },
  ],
};
