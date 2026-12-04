// The May 12, 2026 primary: February 15, 2026 was a Sunday and February 16 Presidents Day, so the
// incumbent deadline moved to February 17; March 1 was a Sunday, so the others' moved to March 2.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD_MEMBER, regent } from './offices.ts';

const ELECTIONS = 'Primary Election: May 12, 2026 General Election: November 3, 2026';
const OPENS =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2026 election cycle. §32-606';
const INCUMBENTS =
  '17-Feb At 5 PM - last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606';
const OTHERS =
  '2-Mar At 5 PM - last day for non-incumbents (new filers) to file for office for the primary election. §32-606';

const EXPECT = [
  { track: 'incumbent', opensOn: '2026-01-05', closesOn: '2026-02-17' },
  { track: 'nonpartisan', opensOn: '2026-01-05', closesOn: '2026-03-02' },
] as const;

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State: 2026 Official Election Calendar',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2026/2026_Election_Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'eaed3cbc0ed98b22335afb280de9fd89f4ec66c2e8892a46c78add3b7ab11dba',
  },
  contests: [
    {
      id: 'ne-2026-schoolBoard-contests',
      office: SCHOOL_BOARD_MEMBER,
      year: 2026,
      expect: [
        { date: '2026-05-12', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'ne-2026-primary-schoolBoard',
      office: SCHOOL_BOARD_MEMBER,
      contest: { date: '2026-05-12', kind: 'primary', party: null },
      expect: EXPECT,
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS}`,
    },
    {
      // Districts 1 and 2 are elected in 2026 (1996 and each six years thereafter).
      id: 'ne-2026-primary-regent',
      office: regent(1),
      contest: { date: '2026-05-12', kind: 'primary', party: null },
      expect: EXPECT,
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS}`,
    },
  ],
};
