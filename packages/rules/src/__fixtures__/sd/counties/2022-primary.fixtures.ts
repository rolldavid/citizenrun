// The county offices' June 7, 2022 primary, as the Secretary of State's 2022 election calendar
// publishes its petition and withdrawal deadlines (PIPE-rules-fixtures). No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, PARTIES, electedYear } from './calendars.ts';
import { COMMISSION, SHERIFF } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'SD',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'sd-2022-county-commission-contests',
      office: COMMISSION,
      year: 2022,
      expect: electedYear('2022-06-07', '2022-11-08', PARTIES),
      quote: 'June 7 PRIMARY ELECTION DAY … November 8 GENERAL ELECTION DAY',
    },
  ],
  cases: [
    {
      id: 'sd-2022-primary-sheriff',
      office: SHERIFF,
      contest: { date: '2022-06-07', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2022-01-01',
          closesOn: '2022-03-29',
          petitionDue: '2022-03-29',
          withdrawalDeadline: '2022-03-31',
        },
      ],
      quote:
        'January 1, 2022 Earliest day for June primary or independent candidates to circulate nominating petitions. (SDCL 12-6-8) … March 29 Last day to file primary election nominating petitions. Registered mail postmarked by the deadline accepted. (SDCL 12-6-4) … March 31 Last day for candidates to file for withdrawal from the primary election - (ARSD 5:02:07:05, SDCL 12-6-8.1) (Two days after filing deadline)',
    },
  ],
};
