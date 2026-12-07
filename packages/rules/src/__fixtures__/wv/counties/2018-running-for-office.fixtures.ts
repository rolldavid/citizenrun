// The 2018 guide: the primary of May 8 and the general of November 6, 2018. Its filing deadlines
// are not cases: the tracks are proved against the holiday list, which starts in 2021 and is not
// extended back for one rule (D-967); the family record lists them as published.
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2018 } from './calendars.ts';
import { COMMISSION, electedYear } from './offices.ts';

const DATES = 'Primary Election – May 8, 2018 General Election – November 6, 2018';

export const fixture: RulesFixture = {
  state: 'WV',
  source: GUIDE_2018,
  contests: [
    {
      id: 'wv-2018-county-commission-contests',
      office: COMMISSION,
      year: 2018,
      expect: electedYear('2018-05-08', '2018-11-06'),
      quote: DATES,
    },
  ],
  cases: [],
};
