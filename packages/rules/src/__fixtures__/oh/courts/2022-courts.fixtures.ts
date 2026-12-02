// The 2022 elections of the courts, as the Franklin County Board of Elections publishes them on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { APPEALS_TENTH, SUPREME_COURT_JUSTICE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day .................................................................................................May 3, 2022";
const FILING = "Filing Deadline (90 days) ................................................................ 4:00 p.m., February 2, 2022";
const INDEPENDENT = "Independent Filing Deadline .................................................................. 4:00 p.m., May 2, 2022";
const GENERAL_DAY = "General Election Day ........................................................................................November 8, 2022";
const GENERAL_WRITE_IN = "Write-In Filing Deadline (72 days)* ................................................4:00 p.m., August 29, 2022";
const SUPREME = "OHIO SUPREME COURT";
const APPEALS = "OHIO COURTS OF APPEALS (10th District)";

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2022 Election Schedule",
    url: "https://vote.franklincountyohio.gov/getmedia/6fb7e1ae-7ab9-41a6-b9ea-6c5e9991db0a/2022-Election-Schedule",
    retrievedOn: '2026-12-02',
    sha256: '8a94226dadf522239f1e031a62a9d3e94e7acbb710b00c30d626f6ef74e9228c',
  },
  contests: [

  ],
  cases: [
    {
      id: 'oh-2022-primary-appeals',
      office: APPEALS_TENTH,
      contest: { date: '2022-05-03', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', closesOn: '2022-02-02', closesTime: '16:00', petitionDue: '2022-02-02' }],
      quote: `${APPEALS} … ${PRIMARY_DAY} … ${FILING}`,
    },
    {
      id: 'oh-2022-general-appeals',
      office: APPEALS_TENTH,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2022-05-02', closesTime: '16:00', petitionDue: '2022-05-02' }],
      quote: `${APPEALS} … ${PRIMARY_DAY} … ${INDEPENDENT} … ${GENERAL_DAY}`,
    },
    {
      id: 'oh-2022-general-appeals-write-in',
      office: APPEALS_TENTH,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2022-08-29', closesTime: '16:00' }],
      quote: `${APPEALS} … ${GENERAL_DAY} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'oh-2022-primary-supreme',
      office: SUPREME_COURT_JUSTICE,
      contest: { date: '2022-05-03', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', closesOn: '2022-02-02', closesTime: '16:00', petitionDue: '2022-02-02' }],
      quote: `${SUPREME} … ${PRIMARY_DAY} … ${FILING}`,
    },
    {
      id: 'oh-2022-general-supreme',
      office: SUPREME_COURT_JUSTICE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2022-05-02', closesTime: '16:00', petitionDue: '2022-05-02' }],
      quote: `${SUPREME} … ${PRIMARY_DAY} … ${INDEPENDENT} … ${GENERAL_DAY}`,
    },
    {
      id: 'oh-2022-general-supreme-write-in',
      office: SUPREME_COURT_JUSTICE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2022-08-29', closesTime: '16:00' }],
      quote: `${SUPREME} … ${GENERAL_DAY} … ${GENERAL_WRITE_IN}`,
    },
  ],
};
