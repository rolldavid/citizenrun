// 2020, a presidential election year: the primary of August 18, at which each major party elects its
// executive committee members, from the Division of Elections' 2019-2021 calendar (an archived copy
// of its own file, D-955).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2020, PRECINCT_COMMITTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'FL',
  source: CALENDAR_2020,
  contests: [
    {
      id: 'fl-party-2020-executive-committee-contests',
      office: PRECINCT_COMMITTEE,
      year: 2020,
      expect: [
        { date: '2020-08-18', kind: 'primary', party: 'democratic' },
        { date: '2020-08-18', kind: 'primary', party: 'republican' },
      ],
      quote:
        'August 18 (Tue) PRIMARY ELECTION §100.061, F.S. – On the Tuesday 11 weeks prior to the General Election.',
    },
  ],
  cases: [],
};
