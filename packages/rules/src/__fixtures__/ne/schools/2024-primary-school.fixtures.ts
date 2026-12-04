// The 2024 cycle: no filing-form deadline moved (February 15 and March 1, 2024 were Thursday and
// Friday); the petition's September 1 was a Sunday and September 2 Labor Day, so it moved to
// Tuesday 3 September.
import type { RulesFixture } from '../../../types.ts';
import { ESU_BOARD_MEMBER, SCHOOL_BOARD_MEMBER, regent, stateBoard } from './offices.ts';

const ELECTIONS = 'Primary Election: May 14, 2024 General Election: November 5, 2024';
const OPENS =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2024 election cycle. §32-606';
const INCUMBENTS =
  '15-Feb At 5 PM - last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606';
const OTHERS =
  '1-Mar At 5 PM - last day for non-incumbents (new filers) to file for office for the primary election. §32-606';
const PRIMARY_WRITE_IN =
  '3-May At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615';
const PETITION = '3-Sep At 5 PM - last day for filing for office by petition. §32-617';
const GENERAL_WRITE_IN =
  '25-Oct At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615';

const GENERAL_ONLY_INCUMBENTS =
  '15-Jul At 5 PM - last day for incumbents (any current office holder) not on the primary election ballot to file. §32-606 Candidates for public power district board of directors (grossing less than 40 million dollars); reclamation district board of directors; educational service unit board; county weed district board; township officers; and village board of trustees.';
const GENERAL_ONLY_OTHERS =
  '1-Aug Last day for non-incumbents (new filers) to file for office. §32-606 Candidates for public power district board of directors (grossing less than 40 million dollars); reclamation district board of directors; educational service unit board; county weed district board; township officers; and village board of trustees.';

const PRIMARY = { date: '2024-05-14', kind: 'primary', party: null } as const;
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

const EXPECT = [
  { track: 'incumbent', opensOn: '2024-01-05', closesOn: '2024-02-15', closesTime: '17:00' },
  { track: 'nonpartisan', opensOn: '2024-01-05', closesOn: '2024-03-01', closesTime: '17:00' },
  { track: 'write_in', closesOn: '2024-05-03', closesTime: '17:00' },
] as const;
const EXPECT_GENERAL = [
  {
    track: 'independent',
    closesOn: '2024-09-03',
    closesTime: '17:00',
    petitionDue: '2024-09-03',
  },
  { track: 'write_in', closesOn: '2024-10-25', closesTime: '17:00' },
] as const;

const PRIMARY_QUOTE = `${OPENS} … ${INCUMBENTS} … ${OTHERS} … ${PRIMARY_WRITE_IN}`;

/** Educational service unit boards file for the general election ballot alone (32-606(2)). */
const EXPECT_GENERAL_ONLY = [
  { track: 'incumbent', opensOn: '2024-01-05', closesOn: '2024-07-15', closesTime: '17:00' },
  { track: 'nonpartisan', opensOn: '2024-01-05', closesOn: '2024-08-01' },
  { track: 'write_in', closesOn: '2024-10-25', closesTime: '17:00' },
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
      expect: [PRIMARY, GENERAL],
      quote: ELECTIONS,
    },
    {
      // Districts 1 to 4 are elected in 2024 (1996 and each four years thereafter).
      id: 'ne-2024-stateBoard-contests',
      office: stateBoard(1),
      year: 2024,
      expect: [PRIMARY, GENERAL],
      quote: ELECTIONS,
    },
    {
      // Educational service unit boards are on the general election ballot alone.
      id: 'ne-2024-esuBoard-contests',
      office: ESU_BOARD_MEMBER,
      year: 2024,
      expect: [GENERAL],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'ne-2024-primary-schoolBoard',
      office: SCHOOL_BOARD_MEMBER,
      contest: PRIMARY,
      expect: EXPECT,
      quote: PRIMARY_QUOTE,
    },
    {
      id: 'ne-2024-general-schoolBoard',
      office: SCHOOL_BOARD_MEMBER,
      contest: GENERAL,
      expect: EXPECT_GENERAL,
      quote: `${PETITION} … ${GENERAL_WRITE_IN}`,
    },
    {
      // District 3 is elected in 2024 (1994 and each six years thereafter).
      id: 'ne-2024-primary-regent',
      office: regent(3),
      contest: PRIMARY,
      expect: EXPECT,
      quote: PRIMARY_QUOTE,
    },
    {
      id: 'ne-2024-primary-stateBoard',
      office: stateBoard(1),
      contest: PRIMARY,
      expect: EXPECT,
      quote: PRIMARY_QUOTE,
    },
    {
      id: 'ne-2024-general-stateBoard',
      office: stateBoard(1),
      contest: GENERAL,
      expect: EXPECT_GENERAL,
      quote: `${PETITION} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'ne-2024-general-esuBoard',
      office: ESU_BOARD_MEMBER,
      contest: GENERAL,
      expect: EXPECT_GENERAL_ONLY,
      quote: `${GENERAL_ONLY_INCUMBENTS} … ${GENERAL_ONLY_OTHERS} … ${GENERAL_WRITE_IN}`,
    },
  ],
};
