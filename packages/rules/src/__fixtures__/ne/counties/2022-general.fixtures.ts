// The county offices' November 8, 2022 general election, as the Secretary of State's 2022 Official
// Election Calendar publishes its petition and write-in deadlines (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { BUTLER_COUNTY_CLERK, HALL_WEED_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NE',
  source: CALENDAR_2022,
  contests: [],
  cases: [
    {
      id: 'ne-2022-general-county-clerk',
      office: BUTLER_COUNTY_CLERK,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        { track: 'independent', closesOn: '2022-09-01' },
        { track: 'write_in', closesOn: '2022-10-28' },
      ],
      quote:
        '1-Sep Last day for filing for office by petition. §32-617 … 28-Oct Last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615',
    },
    {
      id: 'ne-2022-general-county-weed-board',
      office: HALL_WEED_BOARD,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        { track: 'incumbent', closesOn: '2022-07-15' },
        { track: 'nonpartisan', closesOn: '2022-08-01' },
        { track: 'write_in', closesOn: '2022-10-28' },
      ],
      quote:
        '15-Jul Last day for incumbents to file for offices on the general election ballot only. §32-606 … 1-Aug Last day for non-incumbents to file for offices on the general election ballot only. §32-606 … 28-Oct Last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615',
    },
  ],
};
