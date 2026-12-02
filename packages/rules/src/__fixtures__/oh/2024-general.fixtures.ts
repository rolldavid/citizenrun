// The 2024 general election, as the Franklin County Board of Elections publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { casesFor, COUNTY, STATE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day ........................................................................................... March 19, 2024";
const GENERAL_DAY = "General Election Day ........................................................................................November 5, 2024";
const INDEPENDENT = "Independent Filing Deadline ............................................................. 4:00 p.m., March 18, 2024";
const WRITE_IN = "Write-In Filing Deadline (72 days)* ................................................4:00 p.m., August 26, 2024";
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2024 Election Schedule",
    url: "https://www.vote.franklincountyohio.gov/getmedia/f2033e28-b791-4516-8b39-bc7df5ff4eb2/2024-Election-Schedule",
    retrievedOn: '2026-12-02',
    sha256: '422ebfae6485639fe9bfdf6c24d10780af68329fac41ef443627526684eea7f5',
  },
  contests: [],
  cases: [
    ...casesFor(
      'oh-2024-general',
      { ...{ commissioner: COUNTY.commissioner, treasurer: COUNTY.treasurer, prosecutor: COUNTY.prosecutor, sheriff: COUNTY.sheriff, recorder: COUNTY.recorder }, ...{ usSenate: STATE.usSenate, usHouse: STATE.usHouse, stateSenate: STATE.stateSenate, stateHouse: STATE.stateHouse } },
      GENERAL,
      [{ track: 'independent', closesOn: '2024-03-18', closesTime: '16:00', petitionDue: '2024-03-18' }],
      `${PRIMARY_DAY} … ${INDEPENDENT} … ${GENERAL_DAY}`,
    ),
    {
      id: 'oh-2024-general-write-in',
      office: COUNTY.commissioner,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2024-08-26', closesTime: '16:00' }],
      quote: `${GENERAL_DAY} … ${WRITE_IN}`,
    },
  ],
};
