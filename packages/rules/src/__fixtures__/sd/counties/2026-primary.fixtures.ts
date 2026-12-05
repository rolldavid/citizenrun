// The county offices' June 2, 2026 primary, as the Secretary of State's 2026 election calendar
// publishes its petition and withdrawal deadlines (PIPE-rules-fixtures), for one office of each
// county office type. No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, PARTIES, electedYear } from './calendars.ts';
import { COMMISSION, COUNTY_OFFICES } from './offices.ts';

const QUOTE =
  'January 1, 2026 First day of nominating petition circulation for Primary Election candidates and Independent candidates (SDCL 12-6-4.1, 12-6-8). … March 31 Last day for Primary Election nominating petitions to be filed or postmarked by registered mail (SDCL 12-6-4). … April 2 Last day for a candidate’s request to have their name withdrawn from the Primary Election ballot to be filed or postmarked by registered mail (SDCL 12-6-8.1, ARSD 5:02:07:05).';

export const fixture: RulesFixture = {
  state: 'SD',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'sd-2026-county-commission-contests',
      office: COMMISSION,
      year: 2026,
      expect: electedYear('2026-06-02', '2026-11-03', PARTIES),
      quote: 'June 2 PRIMARY ELECTION DAY … November 3 GENERAL ELECTION DAY',
    },
  ],
  cases: COUNTY_OFFICES.map((office) => ({
    id: `sd-2026-primary-${office.templateKey}`,
    office,
    contest: { date: '2026-06-02', kind: 'primary', party: 'republican' },
    expect: [
      {
        track: 'party_primary',
        petitionOpens: '2026-01-01',
        closesOn: '2026-03-31',
        petitionDue: '2026-03-31',
        withdrawalDeadline: '2026-04-02',
      },
    ],
    quote: QUOTE,
  })),
};
