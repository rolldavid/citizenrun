// The county offices' November 3, 2026 general election, as the Secretary of State's 2026 Official
// Election Calendar publishes its petition and write-in deadlines (PIPE-rules-fixtures). August 1,
// the partisan petition deadline since Laws 2025, LB521, was a Saturday, so it moved to Monday 3
// August. One independent case per county office type.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { BUTLER_OFFICES, HALL_WEED_BOARD } from './offices.ts';

const QUOTE =
  '3-Aug At 5 PM - last day for filing for partisan office by petition. §32-617 … 23-Oct At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer or to withdraw a previously filed write-in affidavit. §32-615';

export const fixture: RulesFixture = {
  state: 'NE',
  source: CALENDAR_2026,
  contests: [],
  cases: [
    ...BUTLER_OFFICES.map((office) => ({
      id: `ne-2026-general-${office.templateKey}`,
      office,
      contest: { date: '2026-11-03', kind: 'general' as const, party: null },
      expect: [
        { track: 'independent' as const, closesOn: '2026-08-03', closesTime: '17:00' },
        { track: 'write_in' as const, closesOn: '2026-10-23', closesTime: '17:00' },
      ],
      quote: QUOTE,
    })),
    {
      id: 'ne-2026-general-county-weed-board',
      office: HALL_WEED_BOARD,
      contest: { date: '2026-11-03', kind: 'general' as const, party: null },
      expect: [
        { track: 'incumbent' as const, closesOn: '2026-07-15', closesTime: '17:00' },
        { track: 'nonpartisan' as const, closesOn: '2026-08-03', closesTime: '17:00' },
        { track: 'write_in' as const, closesOn: '2026-10-23', closesTime: '17:00' },
      ],
      quote:
        '15-Jul At 5 PM - last day for incumbents to file for offices on the general election ballot only. §32-606 … 3-Aug At 5 PM - last day for non-incumbents to file for offices on the general election ballot only. §32-606 … 23-Oct At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer or to withdraw a previously filed write-in affidavit. §32-615',
    },
  ],
};
