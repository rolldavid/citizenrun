// The county offices' May 10, 2022 primary, as the Secretary of State's 2022 Official Election
// Calendar publishes its filing deadlines (PIPE-rules-fixtures). The write-in case's date moved
// over Arbor Day, Friday 29 April 2022, a Nebraska holiday the federal list lacks, so the family
// test leaves it to the state test (README "Rules parts" item 4).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, electedYear } from './calendars.ts';
import { BUTLER_COUNTY_CLERK, DOUGLAS_DISTRICT_1, DOUGLAS_DISTRICT_2 } from './offices.ts';

const HEADER = 'Primary Election: May 10, 2022 General Election: November 8, 2022';
const PRIMARY = { date: '2022-05-10', kind: 'primary', party: 'republican' } as const;

export const fixture: RulesFixture = {
  state: 'NE',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'ne-2022-douglas-district-1-elected',
      office: DOUGLAS_DISTRICT_1,
      year: 2022,
      expect: electedYear('2022-05-10', '2022-11-08'),
      quote: HEADER,
    },
    {
      id: 'ne-2022-douglas-district-2-not-up',
      office: DOUGLAS_DISTRICT_2,
      year: 2022,
      expect: [],
      quote: HEADER,
    },
  ],
  cases: [
    {
      id: 'ne-2022-primary-county-clerk',
      office: BUTLER_COUNTY_CLERK,
      contest: PRIMARY,
      expect: [
        { track: 'incumbent', opensOn: '2022-01-05', closesOn: '2022-02-15' },
        { track: 'party_primary', opensOn: '2022-01-05', closesOn: '2022-03-01' },
      ],
      quote:
        '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2022 election cycle. §32-606 … 15-Feb Last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606 … 1-Mar Last day for non-incumbents (new filers) to file for office for the primary election. §32-606',
    },
    {
      id: 'ne-2022-primary-write-in',
      office: BUTLER_COUNTY_CLERK,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2022-05-02' }],
      quote:
        '2-May Last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615',
    },
  ],
};
