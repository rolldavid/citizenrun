// The 2022 general election, as the Franklin County Board of Elections publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { casesFor, COUNTY, STATE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day .................................................................................................May 3, 2022";
const GENERAL_DAY = "General Election Day ........................................................................................November 8, 2022";
const INDEPENDENT = "Independent Filing Deadline .................................................................. 4:00 p.m., May 2, 2022";
const WRITE_IN = "Write-In Filing Deadline (72 days)* ................................................4:00 p.m., August 29, 2022";
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2022 Election Schedule",
    url: "https://vote.franklincountyohio.gov/getmedia/6fb7e1ae-7ab9-41a6-b9ea-6c5e9991db0a/2022-Election-Schedule",
    retrievedOn: '2026-12-02',
    sha256: '8a94226dadf522239f1e031a62a9d3e94e7acbb710b00c30d626f6ef74e9228c',
  },
  contests: [],
  cases: [
    ...casesFor(
      'oh-2022-general',
      { ...{ commissioner: COUNTY.commissioner, auditor: COUNTY.auditor }, ...{ governor: STATE.governor, secretaryOfState: STATE.secretaryOfState, attorneyGeneral: STATE.attorneyGeneral, auditorOfState: STATE.auditorOfState, treasurerOfState: STATE.treasurerOfState, usSenate: STATE.usSenate, usHouse: STATE.usHouse } },
      GENERAL,
      [{ track: 'independent', closesOn: '2022-05-02', closesTime: '16:00', petitionDue: '2022-05-02' }],
      `${PRIMARY_DAY} … ${INDEPENDENT} … ${GENERAL_DAY}`,
    ),
    {
      id: 'oh-2022-general-write-in',
      office: COUNTY.commissioner,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2022-08-29', closesTime: '16:00' }],
      quote: `${GENERAL_DAY} … ${WRITE_IN}`,
    },
  ],
};
