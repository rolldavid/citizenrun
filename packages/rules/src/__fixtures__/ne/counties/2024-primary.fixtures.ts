// The county offices' May 14, 2024 primary, as the Secretary of State's 2024 Official Election
// Calendar publishes its filing deadlines (PIPE-rules-fixtures). No date of the year moved.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, electedYear } from './calendars.ts';
import { BUTLER_COUNTY_CLERK, DOUGLAS_DISTRICT_1, DOUGLAS_DISTRICT_2 } from './offices.ts';

const HEADER = 'Primary Election: May 14, 2024 General Election: November 5, 2024';

export const fixture: RulesFixture = {
  state: 'NE',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'ne-2024-douglas-district-1-not-up',
      office: DOUGLAS_DISTRICT_1,
      year: 2024,
      expect: [],
      quote: HEADER,
    },
    {
      id: 'ne-2024-douglas-district-2-elected',
      office: DOUGLAS_DISTRICT_2,
      year: 2024,
      expect: electedYear('2024-05-14', '2024-11-05'),
      quote: HEADER,
    },
  ],
  cases: [
    {
      id: 'ne-2024-primary-county-clerk',
      office: BUTLER_COUNTY_CLERK,
      contest: { date: '2024-05-14', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'incumbent', opensOn: '2024-01-05', closesOn: '2024-02-15', closesTime: '17:00' },
        {
          track: 'party_primary',
          opensOn: '2024-01-05',
          closesOn: '2024-03-01',
          closesTime: '17:00',
        },
        { track: 'write_in', closesOn: '2024-05-03', closesTime: '17:00' },
      ],
      quote:
        '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2024 election cycle. §32-606 … 15-Feb At 5 PM - last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606 … 1-Mar At 5 PM - last day for non-incumbents (new filers) to file for office for the primary election. §32-606 … 3-May At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615',
    },
  ],
};
