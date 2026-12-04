// The May 10, 2022 primary: no filing deadline moved (February 15 and March 1, 2022 were Tuesdays).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD_MEMBER, regent } from './offices.ts';

const ELECTIONS = 'Primary Election: May 10, 2022 General Election: November 8, 2022';
const OPENS =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2022 election cycle. §32-606';
const INCUMBENTS =
  '15-Feb Last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606';
const OTHERS =
  '1-Mar Last day for non-incumbents (new filers) to file for office for the primary election. §32-606';

const EXPECT = [
  { track: 'incumbent', opensOn: '2022-01-05', closesOn: '2022-02-15' },
  { track: 'nonpartisan', opensOn: '2022-01-05', closesOn: '2022-03-01' },
] as const;

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State: 2022 Official Election Calendar',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2022/2022_Election_Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'cbcc375c3cc7cbeef89247cf90b6ee58116e500692ef3ef936eba393f2b946d6',
  },
  contests: [
    {
      id: 'ne-2022-schoolBoard-contests',
      office: SCHOOL_BOARD_MEMBER,
      year: 2022,
      expect: [
        { date: '2022-05-10', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'ne-2022-primary-schoolBoard',
      office: SCHOOL_BOARD_MEMBER,
      contest: { date: '2022-05-10', kind: 'primary', party: null },
      expect: EXPECT,
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS}`,
    },
    {
      // District 6 is elected in 2022 (1992 and each six years thereafter).
      id: 'ne-2022-primary-regent',
      office: regent(6),
      contest: { date: '2022-05-10', kind: 'primary', party: null },
      expect: EXPECT,
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS}`,
    },
  ],
};
