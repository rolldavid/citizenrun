// Greene County's key dates for 2024: the August 1, 2024 county general election. An independent
// candidate for an office on the March county primary ballot qualifies with the primary candidates,
// by noon on December 14, 2023.
import type { RulesFixture } from '../../../types.ts';
import { GREENE_2024 } from './calendars.ts';
import { GREENE_MAYOR } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TN',
  source: GREENE_2024,
  contests: [],
  cases: [
    {
      id: 'tn-2024-august-county-mayor-independent',
      office: GREENE_MAYOR,
      contest: { date: '2024-08-01', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2023-12-14',
          closesTime: '12:00',
          withdrawalDeadline: '2023-12-21',
        },
      ],
      quote:
        'County Primary Candidates Deadline to Call Primary Tuesday, June 20, 2023 First Day to Pick Up Petitions Monday, October 16, 2023 Qualifying Deadline Thursday, December 14, 2023, 12:00 Noon Withdrawal Deadline Thursday, December 21, 2023, 12:00 Noon',
    },
  ],
};
