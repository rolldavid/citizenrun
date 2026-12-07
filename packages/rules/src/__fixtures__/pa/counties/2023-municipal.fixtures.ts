// The Department of State's 2023 calendar: the county commissioners, elected in 2023 and every fourth
// year from 1955, on the May 16 municipal primary and the November 7 municipal election.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2023, DAYS_2023, PAPERS_2023, PETITIONS_2023, municipalYear } from './calendars.ts';
import { BERKS_COMMISSIONERS } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'PA',
  source: CALENDAR_2023,
  contests: [
    {
      id: 'pa-2023-municipal-berks-commissioners-contests',
      office: BERKS_COMMISSIONERS,
      year: 2023,
      expect: municipalYear('2023-05-16', '2023-11-07'),
      quote: DAYS_2023,
    },
  ],
  cases: [
    {
      id: 'pa-2023-municipal-berks-commissioners-party-primary',
      office: BERKS_COMMISSIONERS,
      contest: { date: '2023-05-16', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2023-02-14',
          petitionOpens: '2023-02-14',
          closesOn: '2023-03-07',
          petitionDue: '2023-03-07',
          closesTime: null,
          withdrawalDeadline: '2023-03-22',
        },
      ],
      quote: PETITIONS_2023,
    },
    {
      id: 'pa-2023-municipal-berks-commissioners-independent',
      office: BERKS_COMMISSIONERS,
      contest: { date: '2023-11-07', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2023-03-08',
          petitionOpens: '2023-03-08',
          closesOn: '2023-08-01',
          petitionDue: '2023-08-01',
          closesTime: null,
        },
      ],
      quote: PAPERS_2023,
    },
  ],
};
