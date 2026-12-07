// The county offices' June 4, 2024 primary, as the Secretary of State's 2024 calendar publishes
// the candidate filing period and the withdrawal deadline (PIPE-rules-fixtures), for one office of
// each county office type. No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, PARTIES_2024, electedYear } from './calendars.ts';
import { COMMISSION, COUNTY_OFFICES } from './offices.ts';

const QUOTE =
  'January 11 Candidate Filing opens 13-10-201(7) … March 11 Candidate Filing closes – 5:00pm Deadline for candidates to withdraw primary election candidacy.';

export const fixture: RulesFixture = {
  state: 'MT',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'mt-2024-county-commission-contests',
      office: COMMISSION,
      year: 2024,
      expect: electedYear('2024-06-04', '2024-11-05', PARTIES_2024),
      quote: 'Primary Election: June 4 General Election: November 5',
    },
  ],
  cases: COUNTY_OFFICES.map((office) => ({
    id: `mt-2024-primary-${office.templateKey}`,
    office,
    contest: { date: '2024-06-04', kind: 'primary', party: 'republican' },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2024-01-11',
        closesOn: '2024-03-11',
        closesTime: '17:00',
        withdrawalDeadline: '2024-03-11',
      },
    ],
    quote: QUOTE,
  })),
};
