// The county offices' November 5, 2024 general election, as the Secretary of State's 2024 Official
// Election Calendar publishes its petition and write-in deadlines (PIPE-rules-fixtures). The
// petition deadline, September 1, fell on a Sunday before Labor Day, so it moved to Tuesday 3
// September.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { BUTLER_COUNTY_CLERK, HALL_WEED_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NE',
  source: CALENDAR_2024,
  contests: [],
  cases: [
    {
      id: 'ne-2024-general-county-clerk',
      office: BUTLER_COUNTY_CLERK,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        { track: 'independent', closesOn: '2024-09-03', closesTime: '17:00' },
        { track: 'write_in', closesOn: '2024-10-25', closesTime: '17:00' },
      ],
      quote:
        '3-Sep At 5 PM - last day for filing for office by petition. §32-617 … 25-Oct At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615',
    },
    {
      id: 'ne-2024-general-county-weed-board',
      office: HALL_WEED_BOARD,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        { track: 'incumbent', closesOn: '2024-07-15', closesTime: '17:00' },
        { track: 'nonpartisan', closesOn: '2024-08-01', closesTime: '17:00' },
        { track: 'write_in', closesOn: '2024-10-25', closesTime: '17:00' },
      ],
      quote:
        '15-Jul At 5 PM - last day for incumbents to file for offices on the general election ballot only. §32-606 … 1-Aug At 5 PM - last day for non-incumbents to file for offices on the general election ballot only. §32-606 … 25-Oct At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615',
    },
  ],
};
