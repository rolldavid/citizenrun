// The Department of State's 2021 calendar: Philadelphia's district attorney, elected in 2021, files on
// the county board's petitions from the thirteenth to the tenth Tuesday before the May 18 municipal
// primary; an independent's nomination papers close on Monday, August 2, 2021, because August 1 was a
// Sunday (1 Pa.C.S. § 1908).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2021, DAYS_2021, PAPERS_2021, PETITIONS_2021, municipalYear } from './calendars.ts';
import { PHILADELPHIA_DISTRICT_ATTORNEY } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'PA',
  source: CALENDAR_2021,
  contests: [
    {
      id: 'pa-2021-municipal-philadelphia-district-attorney-contests',
      office: PHILADELPHIA_DISTRICT_ATTORNEY,
      year: 2021,
      expect: municipalYear('2021-05-18', '2021-11-02'),
      quote: DAYS_2021,
    },
  ],
  cases: [
    {
      id: 'pa-2021-municipal-philadelphia-district-attorney-party-primary',
      office: PHILADELPHIA_DISTRICT_ATTORNEY,
      contest: { date: '2021-05-18', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2021-02-16',
          petitionOpens: '2021-02-16',
          closesOn: '2021-03-09',
          petitionDue: '2021-03-09',
          closesTime: null,
          withdrawalDeadline: '2021-03-24',
        },
      ],
      quote: PETITIONS_2021,
    },
    {
      id: 'pa-2021-municipal-philadelphia-district-attorney-independent',
      office: PHILADELPHIA_DISTRICT_ATTORNEY,
      contest: { date: '2021-11-02', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2021-03-10',
          petitionOpens: '2021-03-10',
          closesOn: '2021-08-02',
          petitionDue: '2021-08-02',
          closesTime: null,
        },
      ],
      quote: PAPERS_2021,
    },
  ],
};
