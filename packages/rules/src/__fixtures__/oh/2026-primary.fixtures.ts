// The 2026 primary, as the Franklin County Board of Elections publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { casesFor, COUNTY, STATE, COUNTY_CENTRAL_COMMITTEE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day ................................................................................................. May 5, 2026";
const FILING = "Filing Deadline (90 days)................................................................ 4:00 p.m., February 4, 2026";
const WRITE_IN = "Write-In Filing Deadline (72 days)* ............................................. 4:00 p.m., February 23, 2026";
const GENERAL_DAY = "General Election Day ........................................................................................ November 3, 2026";
const PRIMARY = { date: '2026-05-05', kind: 'primary', party: 'democratic' } as const;

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2026 Election Schedule with Candidate Requirements",
    url: "https://www.vote.franklincountyohio.gov/getmedia/5a24ba93-6eaa-4cfe-ad8c-77c5aed0e496/2026-Election-Schedule-with-Candidate-Requirements-6",
    retrievedOn: '2026-12-02',
    sha256: 'dfeb41450e364f9f291a2a2ae332a3762c5da0475cad43cb9ee6d69ee13507ed',
  },
  contests: [
    {
      id: 'oh-2026-county-commissioner-primaries',
      office: COUNTY.commissioner,
      year: 2026,
      expect: [
        { date: '2026-05-05', kind: 'primary', party: 'democratic' },
        { date: '2026-05-05', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
  ],
  cases: [
    ...casesFor(
      'oh-2026-primary',
      { ...{ commissioner: COUNTY.commissioner, auditor: COUNTY.auditor }, ...{ governor: STATE.governor, secretaryOfState: STATE.secretaryOfState, attorneyGeneral: STATE.attorneyGeneral, auditorOfState: STATE.auditorOfState, treasurerOfState: STATE.treasurerOfState, usSenate: STATE.usSenate, usHouse: STATE.usHouse, stateSenate: STATE.stateSenate, stateHouse: STATE.stateHouse } },
      PRIMARY,
      [{ track: 'party_primary', closesOn: '2026-02-04', closesTime: '16:00', petitionDue: '2026-02-04' }],
      `${PRIMARY_DAY} … ${FILING}`,
    ),
    {
      id: 'oh-2026-primary-write-in',
      office: COUNTY.commissioner,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2026-02-23', closesTime: '16:00' }],
      quote: `${PRIMARY_DAY} … ${WRITE_IN}`,
    },
    {
      id: 'oh-2026-primary-county-central-committee',
      office: COUNTY_CENTRAL_COMMITTEE,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'party_primary', closesOn: '2026-02-04', closesTime: '16:00', petitionDue: '2026-02-04' }],
      quote: `${PRIMARY_DAY} … ${FILING} … COUNTY CENTRAL COMMITTEE`,
    },
  ],
};
