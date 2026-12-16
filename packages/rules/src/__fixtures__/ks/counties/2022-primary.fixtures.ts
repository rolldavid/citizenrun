// The 2022 elections of a county commissioner, as Sedgwick County's 2022 election information
// publishes the election days and the primary and independent filing deadlines (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SEDGWICK_2022, electedYear } from './calendars.ts';
import { SEDGWICK_COMMISSIONER } from './offices.ts';

const DATES =
  'ELECTION DATES PRIMARY ELECTION | Tuesday, August 2 GENERAL ELECTION | Tuesday, November 8';
const DEADLINES =
  'CANDIDATE FILING DEADLINES PRIMARY ELECTION | 12:00 p.m. Wednesday, June 1 GENERAL ELECTION | 12:00 p.m. Monday, August 1';

export const fixture: RulesFixture = {
  state: 'KS',
  source: SEDGWICK_2022,
  contests: [
    {
      id: 'ks-2022-county-commission-contests',
      office: SEDGWICK_COMMISSIONER,
      year: 2022,
      expect: electedYear('2022-08-02', '2022-11-08'),
      quote: DATES,
    },
  ],
  cases: [
    {
      id: 'ks-2022-primary-county-commission',
      office: SEDGWICK_COMMISSIONER,
      contest: { date: '2022-08-02', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-06-01',
          closesTime: '12:00',
          petitionDue: '2022-06-01',
        },
      ],
      quote: DEADLINES,
    },
    {
      id: 'ks-2022-general-county-commission',
      office: SEDGWICK_COMMISSIONER,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-08-01',
          closesTime: '12:00',
          petitionDue: '2022-08-01',
        },
      ],
      quote: DEADLINES,
    },
  ],
};
