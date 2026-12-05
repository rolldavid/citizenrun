// The 2026 elections of the courts, as the Franklin County Board of Elections publishes them on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { APPEALS_TENTH, COMMON_PLEAS_FRANKLIN, SUPREME_COURT_JUSTICE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day ................................................................................................. May 5, 2026";
const FILING = "Filing Deadline (90 days)................................................................ 4:00 p.m., February 4, 2026";
const PRIMARY_WRITE_IN = "Write-In Filing Deadline (72 days)* ............................................. 4:00 p.m., February 23, 2026";
const INDEPENDENT = "Independent Filing Deadline .................................................................. 4:00 p.m., May 4, 2026";
const GENERAL_DAY = "General Election Day ........................................................................................ November 3, 2026";
const GENERAL_WRITE_IN = "Write-In Filing Deadline (72 days)* ................................................ 4:00 p.m., August 24, 2026";
const SUPREME = "OHIO SUPREME COURT";
const APPEALS = "OHIO COURT OF APPEALS (10th District)";
const COMMON_PLEAS = "FRANKLIN COUNTY COURT OF COMMON PLEAS";
const PARTISAN = "Partisan Primary Ballot";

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
      id: 'oh-2026-appeals-contests',
      office: APPEALS_TENTH,
      year: 2026,
      expect: [
        { date: '2026-05-05', kind: 'primary', party: 'democratic' },
        { date: '2026-05-05', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${APPEALS} … ${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
    {
      id: 'oh-2026-supreme-contests',
      office: SUPREME_COURT_JUSTICE,
      year: 2026,
      expect: [
        { date: '2026-05-05', kind: 'primary', party: 'democratic' },
        { date: '2026-05-05', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${SUPREME} … ${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
    {
      id: 'oh-2026-common-pleas-contests',
      office: COMMON_PLEAS_FRANKLIN,
      year: 2026,
      expect: [
        { date: '2026-05-05', kind: 'primary', party: 'democratic' },
        { date: '2026-05-05', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${COMMON_PLEAS} … ${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
  ],
  cases: [
    {
      id: 'oh-2026-primary-appeals',
      office: APPEALS_TENTH,
      contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', closesOn: '2026-02-04', closesTime: '16:00', petitionDue: '2026-02-04' }],
      quote: `${APPEALS} … ${PRIMARY_DAY} … ${FILING}`,
    },
    {
      id: 'oh-2026-general-appeals',
      office: APPEALS_TENTH,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2026-05-04', closesTime: '16:00', petitionDue: '2026-05-04' }],
      quote: `${APPEALS} … ${PRIMARY_DAY} … ${INDEPENDENT} … ${GENERAL_DAY}`,
    },
    {
      id: 'oh-2026-primary-appeals-write-in',
      office: APPEALS_TENTH,
      contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'write_in', closesOn: '2026-02-23', closesTime: '16:00' }],
      quote: `${APPEALS} … ${PRIMARY_DAY} … ${PRIMARY_WRITE_IN}`,
    },
    {
      id: 'oh-2026-general-appeals-write-in',
      office: APPEALS_TENTH,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-08-24', closesTime: '16:00' }],
      quote: `${APPEALS} … ${GENERAL_DAY} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'oh-2026-primary-supreme',
      office: SUPREME_COURT_JUSTICE,
      contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', closesOn: '2026-02-04', closesTime: '16:00', petitionDue: '2026-02-04' }],
      quote: `${SUPREME} … ${PRIMARY_DAY} … ${FILING}`,
    },
    {
      id: 'oh-2026-general-supreme',
      office: SUPREME_COURT_JUSTICE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2026-05-04', closesTime: '16:00', petitionDue: '2026-05-04' }],
      quote: `${SUPREME} … ${PRIMARY_DAY} … ${INDEPENDENT} … ${GENERAL_DAY}`,
    },
    {
      id: 'oh-2026-primary-common-pleas',
      office: COMMON_PLEAS_FRANKLIN,
      contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', closesOn: '2026-02-04', closesTime: '16:00', petitionDue: '2026-02-04' }],
      quote: `${COMMON_PLEAS} … ${PARTISAN} … ${PRIMARY_DAY} … ${FILING}`,
    },
    {
      id: 'oh-2026-general-common-pleas',
      office: COMMON_PLEAS_FRANKLIN,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2026-05-04', closesTime: '16:00', petitionDue: '2026-05-04' }],
      quote: `${COMMON_PLEAS} … ${PRIMARY_DAY} … ${INDEPENDENT} … ${GENERAL_DAY}`,
    },
    {
      id: 'oh-2026-primary-common-pleas-write-in',
      office: COMMON_PLEAS_FRANKLIN,
      contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'write_in', closesOn: '2026-02-23', closesTime: '16:00' }],
      quote: `${COMMON_PLEAS} … ${PRIMARY_DAY} … ${PRIMARY_WRITE_IN}`,
    },
  ],
};
