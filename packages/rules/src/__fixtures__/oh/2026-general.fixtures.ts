// The 2026 general election, as the Franklin County Board of Elections publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { casesFor, COUNTY, STATE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day ................................................................................................. May 5, 2026";
const GENERAL_DAY = "General Election Day ........................................................................................ November 3, 2026";
const INDEPENDENT = "Independent Filing Deadline .................................................................. 4:00 p.m., May 4, 2026";
const WRITE_IN = "Write-In Filing Deadline (72 days)* ................................................ 4:00 p.m., August 24, 2026";
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2026 Election Schedule with Candidate Requirements",
    url: "https://www.vote.franklincountyohio.gov/getmedia/5a24ba93-6eaa-4cfe-ad8c-77c5aed0e496/2026-Election-Schedule-with-Candidate-Requirements-6",
    retrievedOn: '2026-12-02',
    sha256: 'dfeb41450e364f9f291a2a2ae332a3762c5da0475cad43cb9ee6d69ee13507ed',
  },
  contests: [],
  cases: [
    ...casesFor(
      'oh-2026-general',
      { ...{ commissioner: COUNTY.commissioner, auditor: COUNTY.auditor }, ...{ governor: STATE.governor, secretaryOfState: STATE.secretaryOfState, attorneyGeneral: STATE.attorneyGeneral, auditorOfState: STATE.auditorOfState, treasurerOfState: STATE.treasurerOfState, usSenate: STATE.usSenate, usHouse: STATE.usHouse, stateSenate: STATE.stateSenate, stateHouse: STATE.stateHouse } },
      GENERAL,
      [{ track: 'independent', closesOn: '2026-05-04', closesTime: '16:00', petitionDue: '2026-05-04' }],
      `${PRIMARY_DAY} … ${INDEPENDENT} … ${GENERAL_DAY}`,
    ),
    {
      id: 'oh-2026-general-write-in',
      office: COUNTY.commissioner,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2026-08-24', closesTime: '16:00' }],
      quote: `${GENERAL_DAY} … ${WRITE_IN}`,
    },
  ],
};
