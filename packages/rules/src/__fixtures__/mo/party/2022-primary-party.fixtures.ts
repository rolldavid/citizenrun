// Carroll County's township and ward committeemen and committeewomen at the August 2, 2022 primary,
// from the county clerk's notice of offices.
import type { RulesFixture } from '../../../types.ts';
import { CARROLL_COMMITTEE, NOTICE_2022 } from './offices.ts';

const TITLE =
  'Notice of Offices for Which Candidates are to be Nominated at the August 2, 2022 Primary Election';
const WINDOW =
  'NOTICE IS HEREBY GIVEN to persons wishing to file a declaration of candidacy to appear as a candidate for nomination at the primary election that filing will open on Tuesday, February 22, 2022 at 8:00 a.m. and will continue until Tuesday, March 29, 2022 at 5:00 p.m.';
const OFFICES =
  'Declarations of candidacy may be filed for the following political officers who are to be elected at the Primary Election: Township or Ward Committeeman Township or Ward Committeewoman';

export const fixture: RulesFixture = {
  state: 'MO',
  source: NOTICE_2022,
  contests: [
    {
      id: 'mo-2022-carroll-committee-contests',
      office: CARROLL_COMMITTEE,
      year: 2022,
      expect: [{ date: '2022-08-02', kind: 'primary', party: null }],
      quote: `${TITLE} … ${OFFICES}`,
    },
  ],
  cases: [
    {
      id: 'mo-2022-primary-carrollCommittee',
      office: CARROLL_COMMITTEE,
      contest: { date: '2022-08-02', kind: 'primary', party: null },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-02-22',
          closesOn: '2022-03-29',
          closesTime: '17:00',
        },
      ],
      quote: `${TITLE} ${WINDOW} … ${OFFICES}`,
    },
  ],
};
