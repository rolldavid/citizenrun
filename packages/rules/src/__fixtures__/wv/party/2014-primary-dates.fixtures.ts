// The May 13, 2014 primary, which elected the executive committees, from the Secretary of State's
// 2014 primary election dates (a Wayback Machine copy of its own page, D-955). The office page of
// the same site lists the committees on that primary: "In the 2014 Primary Election voters will
// select State, District and County Execuitve Committee members."
import type { RulesFixture } from '../../../types.ts';
import { KANAWHA_STATE_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title:
      'West Virginia Secretary of State, 2014 Election, Primary Election Dates (web.archive.org capture 20140301110352 of the page served over http)',
    url: 'https://www.sos.wv.gov/elections/2014Election/Dates/Pages/Primary-Election-Dates.aspx',
    retrievedOn: '2026-12-07',
    sha256: '54ae14b3492bca4a1db5c6c5e83961dc34aa7bfa9eecf94c1c7a7e98806423f5',
  },
  contests: [
    {
      id: 'wv-2014-executive-committee-contests',
      office: KANAWHA_STATE_MEMBER,
      year: 2014,
      expect: [
        { date: '2014-05-13', kind: 'primary', party: 'democratic' },
        { date: '2014-05-13', kind: 'primary', party: 'republican' },
      ],
      quote: 'Primary Election Day Tuesday, May 13, 2014 Polls open 6:30 a.m. through 7:30 p.m.',
    },
  ],
  cases: [],
};
