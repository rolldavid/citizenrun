// The 2024 primary, as the Franklin County Board of Elections publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { casesFor, COUNTY, STATE, COUNTY_CENTRAL_COMMITTEE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day ........................................................................................... March 19, 2024";
const FILING = "Filing Deadline (90 days) ............................................................ 4:00 p.m., December 20, 2023";
const WRITE_IN = "Write-In Filing Deadline (72 days)* ................................................. 4:00 p.m., January 8, 2024";
const GENERAL_DAY = "General Election Day ........................................................................................November 5, 2024";
const PRIMARY = { date: '2024-03-19', kind: 'primary', party: 'democratic' } as const;

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2024 Election Schedule",
    url: "https://www.vote.franklincountyohio.gov/getmedia/f2033e28-b791-4516-8b39-bc7df5ff4eb2/2024-Election-Schedule",
    retrievedOn: '2026-12-02',
    sha256: '422ebfae6485639fe9bfdf6c24d10780af68329fac41ef443627526684eea7f5',
  },
  contests: [
    {
      id: 'oh-2024-county-commissioner-primaries',
      office: COUNTY.commissioner,
      year: 2024,
      expect: [
        { date: '2024-03-19', kind: 'primary', party: 'democratic' },
        { date: '2024-03-19', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
  ],
  cases: [
    ...casesFor(
      'oh-2024-primary',
      { ...{ commissioner: COUNTY.commissioner, treasurer: COUNTY.treasurer, prosecutor: COUNTY.prosecutor, sheriff: COUNTY.sheriff, recorder: COUNTY.recorder }, ...{ usSenate: STATE.usSenate, usHouse: STATE.usHouse, stateSenate: STATE.stateSenate, stateHouse: STATE.stateHouse } },
      PRIMARY,
      [{ track: 'party_primary', closesOn: '2023-12-20', closesTime: '16:00', petitionDue: '2023-12-20' }],
      `${PRIMARY_DAY} … ${FILING}`,
    ),
    {
      id: 'oh-2024-primary-write-in',
      office: COUNTY.commissioner,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2024-01-08', closesTime: '16:00' }],
      quote: `${PRIMARY_DAY} … ${WRITE_IN}`,
    },
    {
      id: 'oh-2024-primary-county-central-committee',
      office: COUNTY_CENTRAL_COMMITTEE,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'party_primary', closesOn: '2023-12-20', closesTime: '16:00', petitionDue: '2023-12-20' }],
      quote: `${PRIMARY_DAY} … ${FILING} … COUNTY CENTRAL COMMITTEE`,
    },
  ],
};
