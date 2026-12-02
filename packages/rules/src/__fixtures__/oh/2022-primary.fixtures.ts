// The 2022 primary, as the Franklin County Board of Elections publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { casesFor, COUNTY, STATE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day .................................................................................................May 3, 2022";
const FILING = "Filing Deadline (90 days) ................................................................ 4:00 p.m., February 2, 2022";
const GENERAL_DAY = "General Election Day ........................................................................................November 8, 2022";
const STATE_COMMITTEE = "STATE CENTRAL COMMITTEE";
const MINOR = "Minor Party Candidate";
const GREEN = "Green";
const PRIMARY = { date: '2022-05-03', kind: 'primary', party: 'democratic' } as const;

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2022 Election Schedule",
    url: "https://vote.franklincountyohio.gov/getmedia/6fb7e1ae-7ab9-41a6-b9ea-6c5e9991db0a/2022-Election-Schedule",
    retrievedOn: '2026-12-02',
    sha256: '8a94226dadf522239f1e031a62a9d3e94e7acbb710b00c30d626f6ef74e9228c',
  },
  contests: [
    {
      id: 'oh-2022-county-commissioner-primaries',
      office: COUNTY.commissioner,
      year: 2022,
      expect: [
        { date: '2022-05-03', kind: 'primary', party: 'democratic' },
        { date: '2022-05-03', kind: 'primary', party: 'republican' },
        { date: '2022-05-03', kind: 'primary', party: 'green' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_DAY} … ${GENERAL_DAY} … ${STATE_COMMITTEE} … ${MINOR} ${GREEN}`,
    },
  ],
  cases: [
    ...casesFor(
      'oh-2022-primary',
      { ...{ commissioner: COUNTY.commissioner, auditor: COUNTY.auditor }, ...{ governor: STATE.governor, secretaryOfState: STATE.secretaryOfState, attorneyGeneral: STATE.attorneyGeneral, auditorOfState: STATE.auditorOfState, treasurerOfState: STATE.treasurerOfState, usSenate: STATE.usSenate, usHouse: STATE.usHouse } },
      PRIMARY,
      [{ track: 'party_primary', closesOn: '2022-02-02', closesTime: '16:00', petitionDue: '2022-02-02' }],
      `${PRIMARY_DAY} … ${FILING}`,
    ),
  ],
};
