// The May 14, 2024 primary: no filing deadline moved (February 15 and March 1, 2024 were Thursday and Friday).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD_MEMBER, regent } from './offices.ts';

const ELECTIONS = 'Primary Election: May 14, 2024 General Election: November 5, 2024';
const OPENS =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2024 election cycle. §32-606';
const INCUMBENTS =
  '15-Feb At 5 PM - last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606';
const OTHERS =
  '1-Mar At 5 PM - last day for non-incumbents (new filers) to file for office for the primary election. §32-606';

const EXPECT = [
  { track: 'incumbent', opensOn: '2024-01-05', closesOn: '2024-02-15' },
  { track: 'nonpartisan', opensOn: '2024-01-05', closesOn: '2024-03-01' },
] as const;

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State: 2024 Official Election Calendar',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2024/2024%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '85bbbd02faca66d12c536ef80968b8d29488f7e970a9a0a6b24e29549fbee79a',
  },
  contests: [
    {
      id: 'ne-2024-schoolBoard-contests',
      office: SCHOOL_BOARD_MEMBER,
      year: 2024,
      expect: [
        { date: '2024-05-14', kind: 'primary', party: null },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'ne-2024-primary-schoolBoard',
      office: SCHOOL_BOARD_MEMBER,
      contest: { date: '2024-05-14', kind: 'primary', party: null },
      expect: EXPECT,
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS}`,
    },
    {
      // District 3 is elected in 2024 (1994 and each six years thereafter).
      id: 'ne-2024-primary-regent',
      office: regent(3),
      contest: { date: '2024-05-14', kind: 'primary', party: null },
      expect: EXPECT,
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS}`,
    },
  ],
};
