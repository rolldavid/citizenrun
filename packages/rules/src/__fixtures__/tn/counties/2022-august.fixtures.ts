// Jefferson County's 2022 schedule: the August 4, 2022 county general election. An independent
// candidate for an office on the county primary ballot qualifies with the primary candidates, by
// noon on February 17, and withdraws by noon on February 24.
import type { RulesFixture } from '../../../types.ts';
import { JEFFERSON_2022 } from './calendars.ts';
import { JEFFERSON_MAYOR } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TN',
  source: JEFFERSON_2022,
  contests: [],
  cases: [
    {
      id: 'tn-2022-august-county-mayor-independent',
      office: JEFFERSON_MAYOR,
      contest: { date: '2022-08-04', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-02-17',
          closesTime: '12:00',
          withdrawalDeadline: '2022-02-24',
        },
      ],
      quote:
        'May 3, 2022 County Primary December 20, 2021 12:00 NOON February 17, 2022 12:00 NOON February 24, 2022',
    },
  ],
};
