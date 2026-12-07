// The county offices' June 7, 2022 primary, as the Secretary of State's 2022 calendar publishes
// the candidate filing period and the withdrawal deadline (PIPE-rules-fixtures), for one office of
// each county office type. No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, PARTIES_2022, electedYear } from './calendars.ts';
import { COMMISSION, COUNTY_OFFICES } from './offices.ts';

const QUOTE =
  'January 13 Candidate Filing opens 13-10-201 (7) … March 14 Candidate Filing closes – 5:00pm Deadline for candidates to withdraw primary election candidacy.';

export const fixture: RulesFixture = {
  state: 'MT',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'mt-2022-county-commission-contests',
      office: COMMISSION,
      year: 2022,
      expect: electedYear('2022-06-07', '2022-11-08', PARTIES_2022),
      quote: 'JUNE 7 PRIMARY ELECTION 13-1-107(1) … NOVEMBER 8 GENERAL ELECTION 13-1-104(2)',
    },
  ],
  cases: COUNTY_OFFICES.map((office) => ({
    id: `mt-2022-primary-${office.templateKey}`,
    office,
    contest: { date: '2022-06-07', kind: 'primary', party: 'republican' },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2022-01-13',
        closesOn: '2022-03-14',
        closesTime: '17:00',
        withdrawalDeadline: '2022-03-14',
      },
    ],
    quote: QUOTE,
  })),
};
