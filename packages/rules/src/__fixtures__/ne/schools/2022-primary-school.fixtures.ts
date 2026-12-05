// The 2022 cycle: no filing-form deadline moved (February 15 and March 1, 2022 were Tuesdays). The
// primary's write-in affidavit, due Friday 29 April, Arbor Day, moved to Monday 2 May over a
// Nebraska holiday the federal list lacks, so its two cases are the state test's
// (NE_SCHOOLS_STATE_TEST_CASES).
import type { RulesFixture } from '../../../types.ts';
import { ESU_BOARD_MEMBER, SCHOOL_BOARD_MEMBER, regent, stateBoard } from './offices.ts';

const ELECTIONS = 'Primary Election: May 10, 2022 General Election: November 8, 2022';
const OPENS =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2022 election cycle. §32-606';
const INCUMBENTS =
  '15-Feb Last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606';
const OTHERS =
  '1-Mar Last day for non-incumbents (new filers) to file for office for the primary election. §32-606';
const PRIMARY_WRITE_IN =
  '2-May Last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615';
const PETITION = '1-Sep Last day for filing for office by petition. §32-617';
const GENERAL_WRITE_IN =
  '28-Oct Last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615';

const GENERAL_ONLY_INCUMBENTS =
  '15-Jul Last day for incumbents (any current office holder) not on the primary election ballot to file. §32-606 Candidates for public power district board of directors (grossing less than 40 million dollars); reclamation district board of directors; educational service unit board; county weed district board; township officers; and village board of trustees.';
const GENERAL_ONLY_OTHERS =
  '1-Aug Last day for non-incumbents (new filers) to file for office. §32-606 Candidates for public power district board of directors (grossing less than 40 million dollars); reclamation district board of directors; educational service unit board; county weed district board; township officers; and village board of trustees.';

const PRIMARY = { date: '2022-05-10', kind: 'primary', party: null } as const;
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

const EXPECT = [
  { track: 'incumbent', opensOn: '2022-01-05', closesOn: '2022-02-15' },
  { track: 'nonpartisan', opensOn: '2022-01-05', closesOn: '2022-03-01' },
] as const;
const EXPECT_GENERAL = [
  { track: 'independent', closesOn: '2022-09-01', petitionDue: '2022-09-01' },
  { track: 'write_in', closesOn: '2022-10-28' },
] as const;

/** Educational service unit boards file for the general election ballot alone (32-606(2)). */
const EXPECT_GENERAL_ONLY = [
  { track: 'incumbent', opensOn: '2022-01-05', closesOn: '2022-07-15' },
  { track: 'nonpartisan', opensOn: '2022-01-05', closesOn: '2022-08-01' },
  { track: 'write_in', closesOn: '2022-10-28' },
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
      expect: [PRIMARY, GENERAL],
      quote: ELECTIONS,
    },
    {
      // Districts 5 to 8 are elected in 2022 (1994 and each four years thereafter).
      id: 'ne-2022-stateBoard-contests',
      office: stateBoard(5),
      year: 2022,
      expect: [PRIMARY, GENERAL],
      quote: ELECTIONS,
    },
    {
      // Educational service unit boards are on the general election ballot alone.
      id: 'ne-2022-esuBoard-contests',
      office: ESU_BOARD_MEMBER,
      year: 2022,
      expect: [GENERAL],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'ne-2022-primary-schoolBoard',
      office: SCHOOL_BOARD_MEMBER,
      contest: PRIMARY,
      expect: EXPECT,
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS}`,
    },
    {
      id: 'ne-2022-primary-schoolBoard-write-in',
      office: SCHOOL_BOARD_MEMBER,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2022-05-02' }],
      quote: PRIMARY_WRITE_IN,
    },
    {
      id: 'ne-2022-general-schoolBoard',
      office: SCHOOL_BOARD_MEMBER,
      contest: GENERAL,
      expect: EXPECT_GENERAL,
      quote: `${PETITION} … ${GENERAL_WRITE_IN}`,
    },
    {
      // District 6 is elected in 2022 (1992 and each six years thereafter).
      id: 'ne-2022-primary-regent',
      office: regent(6),
      contest: PRIMARY,
      expect: EXPECT,
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS}`,
    },
    {
      id: 'ne-2022-primary-stateBoard',
      office: stateBoard(5),
      contest: PRIMARY,
      expect: EXPECT,
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS}`,
    },
    {
      id: 'ne-2022-primary-stateBoard-write-in',
      office: stateBoard(5),
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2022-05-02' }],
      quote: PRIMARY_WRITE_IN,
    },
    {
      id: 'ne-2022-general-stateBoard',
      office: stateBoard(5),
      contest: GENERAL,
      expect: EXPECT_GENERAL,
      quote: `${PETITION} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'ne-2022-general-esuBoard',
      office: ESU_BOARD_MEMBER,
      contest: GENERAL,
      expect: EXPECT_GENERAL_ONLY,
      quote: `${GENERAL_ONLY_INCUMBENTS} … ${GENERAL_ONLY_OTHERS} … ${GENERAL_WRITE_IN}`,
    },
  ],
};
