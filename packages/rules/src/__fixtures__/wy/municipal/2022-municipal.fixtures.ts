// The 2022 municipal primary of 2022-08-16: the application for nomination's window of W.S.
// 22-23-302, 96 to 81 days before the primary (2022-05-12 to 2022-05-27), as the City of Cheyenne's
// clerk published it for the city council.
import type { RulesFixture } from '../../../types.ts';
import { CHEYENNE_COUNCIL } from './offices.ts';
import { CHEYENNE_2022 } from './sources.ts';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CHEYENNE_2022,
  contests: [],
  cases: [
    {
      id: 'wy-2022-municipal-cheyenne-council-application',
      office: CHEYENNE_COUNCIL,
      contest: { date: '2022-08-16', kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2022-05-12', closesOn: '2022-05-27' }],
      quote:
        'Dates to File: May 12, 2022 through May 27, 2022 during regular office hours (8:00 am - 5:00 pm)',
    },
  ],
};
