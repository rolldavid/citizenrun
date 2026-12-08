// The Secretary of State's elections database: the College of Western Idaho's trustee contest of
// the 5 November 2024 general election, the even-year November election of the community colleges.
import type { RulesFixture } from '../../../types.ts';
import { COLLEGE_TRUSTEE, TRUSTEE } from './offices.ts';

const QUOTE = '2024 Nov 5 :: General Election :: College of Western Idaho Trustee :: District 1';

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title:
      'State of Idaho Elections Database, 2024 Nov 5 General Election, College of Western Idaho Trustee, District 1',
    url: 'https://canvass.sos.idaho.gov/contests/view/19551',
    retrievedOn: '2026-12-07',
    sha256: '574476d96bd1c0f9dba0628f0fd80492576177ac954128488341887e4fe249d2',
  },
  contests: [
    {
      id: 'id-2024-college-trustees',
      office: COLLEGE_TRUSTEE,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote: QUOTE,
    },
    {
      // School district trustees are elected in odd years only (33-503(1)).
      id: 'id-2024-school-trustees',
      office: TRUSTEE,
      year: 2024,
      expect: [],
      quote: QUOTE,
    },
  ],
  cases: [],
};
