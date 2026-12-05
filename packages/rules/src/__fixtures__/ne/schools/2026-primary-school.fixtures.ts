// The 2026 cycle: February 15, 2026 was a Sunday and February 16 Presidents Day, so the incumbent
// deadline moved to February 17; March 1 was a Sunday, so the others' moved to March 2.
import type { RulesFixture } from '../../../types.ts';
import { ESU_BOARD_MEMBER, SCHOOL_BOARD_MEMBER, regent, stateBoard } from './offices.ts';

const ELECTIONS = 'Primary Election: May 12, 2026 General Election: November 3, 2026';
const OPENS =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2026 election cycle. §32-606';
const INCUMBENTS =
  '17-Feb At 5 PM - last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606';
const OTHERS =
  '2-Mar At 5 PM - last day for non-incumbents (new filers) to file for office for the primary election. §32-606';
const PRIMARY_WRITE_IN =
  '1-May At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer or to withdraw a previously filed write-in affidavit. §32-615';
const PETITION =
  '1-Sep At 5 PM - last day for filing for nonpartisan office by petition. §32-617';
const GENERAL_WRITE_IN =
  '23-Oct At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer or to withdraw a previously filed write-in affidavit. §32-615';

const GENERAL_ONLY_INCUMBENTS =
  '15-Jul At 5 PM - last day for incumbents (any current office holder) not on the primary election ballot to file. §32-606 Candidates for public power district board of directors (grossing less than 40 million dollars); reclamation district board of directors; educational service unit board; county weed district board; township officers; and village board of trustees.';
const GENERAL_ONLY_OTHERS =
  '3-Aug At 5 PM - Last day for non-incumbents (new filers) not on the primary election ballot to file. §32-606 Candidates for public power district board of directors (grossing less than 40 million dollars); reclamation district board of directors; educational service unit board; county weed district board; township officers; and village board of trustees.';

const PRIMARY = { date: '2026-05-12', kind: 'primary', party: null } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

const EXPECT = [
  { track: 'incumbent', opensOn: '2026-01-05', closesOn: '2026-02-17', closesTime: '17:00' },
  { track: 'nonpartisan', opensOn: '2026-01-05', closesOn: '2026-03-02', closesTime: '17:00' },
  { track: 'write_in', closesOn: '2026-05-01', closesTime: '17:00' },
] as const;
const EXPECT_GENERAL = [
  {
    track: 'independent',
    closesOn: '2026-09-01',
    closesTime: '17:00',
    petitionDue: '2026-09-01',
  },
  { track: 'write_in', closesOn: '2026-10-23', closesTime: '17:00' },
] as const;

const PRIMARY_QUOTE = `${OPENS} … ${INCUMBENTS} … ${OTHERS} … ${PRIMARY_WRITE_IN}`;

/** Educational service unit boards file for the general election ballot alone (32-606(2)). */
const EXPECT_GENERAL_ONLY = [
  { track: 'incumbent', opensOn: '2026-01-05', closesOn: '2026-07-15', closesTime: '17:00' },
  { track: 'nonpartisan', opensOn: '2026-01-05', closesOn: '2026-08-03', closesTime: '17:00' },
  { track: 'write_in', closesOn: '2026-10-23', closesTime: '17:00' },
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
      expect: [PRIMARY, GENERAL],
      quote: ELECTIONS,
    },
    {
      // Districts 5 to 8 are elected in 2026 (1994 and each four years thereafter).
      id: 'ne-2026-stateBoard-contests',
      office: stateBoard(5),
      year: 2026,
      expect: [PRIMARY, GENERAL],
      quote: ELECTIONS,
    },
    {
      // Educational service unit boards are on the general election ballot alone.
      id: 'ne-2026-esuBoard-contests',
      office: ESU_BOARD_MEMBER,
      year: 2026,
      expect: [GENERAL],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'ne-2026-primary-schoolBoard',
      office: SCHOOL_BOARD_MEMBER,
      contest: PRIMARY,
      expect: EXPECT,
      quote: PRIMARY_QUOTE,
    },
    {
      id: 'ne-2026-general-schoolBoard',
      office: SCHOOL_BOARD_MEMBER,
      contest: GENERAL,
      expect: EXPECT_GENERAL,
      quote: `${PETITION} … ${GENERAL_WRITE_IN}`,
    },
    {
      // Districts 1 and 2 are elected in 2026 (1996 and each six years thereafter).
      id: 'ne-2026-primary-regent',
      office: regent(1),
      contest: PRIMARY,
      expect: EXPECT,
      quote: PRIMARY_QUOTE,
    },
    {
      id: 'ne-2026-primary-stateBoard',
      office: stateBoard(5),
      contest: PRIMARY,
      expect: EXPECT,
      quote: PRIMARY_QUOTE,
    },
    {
      id: 'ne-2026-general-stateBoard',
      office: stateBoard(5),
      contest: GENERAL,
      expect: EXPECT_GENERAL,
      quote: `${PETITION} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'ne-2026-general-esuBoard',
      office: ESU_BOARD_MEMBER,
      contest: GENERAL,
      expect: EXPECT_GENERAL_ONLY,
      quote: `${GENERAL_ONLY_INCUMBENTS} … ${GENERAL_ONLY_OTHERS} … ${GENERAL_WRITE_IN}`,
    },
  ],
};
