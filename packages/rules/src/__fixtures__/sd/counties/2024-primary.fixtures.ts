// The county offices' June 4, 2024 primary, as the Secretary of State's 2024 election calendar
// publishes its petition and withdrawal deadlines (PIPE-rules-fixtures). No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, PARTIES_2024, electedYear } from './calendars.ts';
import { COMMISSION, TREASURER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'SD',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'sd-2024-county-commission-contests',
      office: COMMISSION,
      year: 2024,
      expect: electedYear('2024-06-04', '2024-11-05', PARTIES_2024),
      quote: 'June 4 PRIMARY ELECTION DAY … November 5 GENERAL ELECTION DAY',
    },
  ],
  cases: [
    {
      id: 'sd-2024-primary-county-treasurer',
      office: TREASURER,
      contest: { date: '2024-06-04', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2024-01-01',
          closesOn: '2024-03-26',
          petitionDue: '2024-03-26',
          withdrawalDeadline: '2024-03-28',
        },
      ],
      quote:
        'January 1, 2024 Earliest day for June primary or independent candidates to circulate nominating petitions. (SDCL 12-6-8) … March 26 Last day to file primary election nominating petitions. Registered mail postmarked by the deadline accepted. (SDCL 12-6-4) … March 28 Last day for candidates to file for withdrawal from the primary election - (ARSD 5:02:07:05, SDCL 12-6-8.1) (Two days after filing deadline)',
    },
  ],
};
