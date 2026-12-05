// The 2024 elections of the courts, as the Franklin County Board of Elections publishes them on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { APPEALS_TENTH, COMMON_PLEAS_FRANKLIN, SUPREME_COURT_JUSTICE } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day ........................................................................................... March 19, 2024";
const FILING = "Filing Deadline (90 days) ............................................................ 4:00 p.m., December 20, 2023";
const PRIMARY_WRITE_IN = "Write-In Filing Deadline (72 days)* ................................................. 4:00 p.m., January 8, 2024";
const INDEPENDENT = "Independent Filing Deadline ............................................................. 4:00 p.m., March 18, 2024";
const GENERAL_DAY = "General Election Day ........................................................................................November 5, 2024";
const GENERAL_WRITE_IN = "Write-In Filing Deadline (72 days)* ................................................4:00 p.m., August 26, 2024";
const SUPREME = "OHIO SUPREME COURT";
const APPEALS = "OHIO COURT OF APPEALS (10th District)";
const COMMON_PLEAS = "FRANKLIN COUNTY COURT OF COMMON PLEAS";
const PARTISAN = "Partisan Primary Ballot";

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
      id: 'oh-2024-appeals-contests',
      office: APPEALS_TENTH,
      year: 2024,
      expect: [
        { date: '2024-03-19', kind: 'primary', party: 'democratic' },
        { date: '2024-03-19', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: `${APPEALS} … ${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
    {
      id: 'oh-2024-supreme-contests',
      office: SUPREME_COURT_JUSTICE,
      year: 2024,
      expect: [
        { date: '2024-03-19', kind: 'primary', party: 'democratic' },
        { date: '2024-03-19', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: `${SUPREME} … ${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
    {
      id: 'oh-2024-common-pleas-contests',
      office: COMMON_PLEAS_FRANKLIN,
      year: 2024,
      expect: [
        { date: '2024-03-19', kind: 'primary', party: 'democratic' },
        { date: '2024-03-19', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: `${COMMON_PLEAS} … ${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
  ],
  cases: [
    {
      id: 'oh-2024-primary-appeals',
      office: APPEALS_TENTH,
      contest: { date: '2024-03-19', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', closesOn: '2023-12-20', closesTime: '16:00', petitionDue: '2023-12-20' }],
      quote: `${APPEALS} … ${PRIMARY_DAY} … ${FILING}`,
    },
    {
      id: 'oh-2024-general-appeals',
      office: APPEALS_TENTH,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2024-03-18', closesTime: '16:00', petitionDue: '2024-03-18' }],
      quote: `${APPEALS} … ${PRIMARY_DAY} … ${INDEPENDENT} … ${GENERAL_DAY}`,
    },
    {
      id: 'oh-2024-primary-appeals-write-in',
      office: APPEALS_TENTH,
      contest: { date: '2024-03-19', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'write_in', closesOn: '2024-01-08', closesTime: '16:00' }],
      quote: `${APPEALS} … ${PRIMARY_DAY} … ${PRIMARY_WRITE_IN}`,
    },
    {
      id: 'oh-2024-general-appeals-write-in',
      office: APPEALS_TENTH,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-08-26', closesTime: '16:00' }],
      quote: `${APPEALS} … ${GENERAL_DAY} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'oh-2024-primary-supreme',
      office: SUPREME_COURT_JUSTICE,
      contest: { date: '2024-03-19', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', closesOn: '2023-12-20', closesTime: '16:00', petitionDue: '2023-12-20' }],
      quote: `${SUPREME} … ${PRIMARY_DAY} … ${FILING}`,
    },
    {
      id: 'oh-2024-general-supreme',
      office: SUPREME_COURT_JUSTICE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2024-03-18', closesTime: '16:00', petitionDue: '2024-03-18' }],
      quote: `${SUPREME} … ${PRIMARY_DAY} … ${INDEPENDENT} … ${GENERAL_DAY}`,
    },
    {
      id: 'oh-2024-primary-common-pleas',
      office: COMMON_PLEAS_FRANKLIN,
      contest: { date: '2024-03-19', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', closesOn: '2023-12-20', closesTime: '16:00', petitionDue: '2023-12-20' }],
      quote: `${COMMON_PLEAS} … ${PARTISAN} … ${PRIMARY_DAY} … ${FILING}`,
    },
    {
      id: 'oh-2024-general-common-pleas',
      office: COMMON_PLEAS_FRANKLIN,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2024-03-18', closesTime: '16:00', petitionDue: '2024-03-18' }],
      quote: `${COMMON_PLEAS} … ${PRIMARY_DAY} … ${INDEPENDENT} … ${GENERAL_DAY}`,
    },
    {
      id: 'oh-2024-primary-common-pleas-write-in',
      office: COMMON_PLEAS_FRANKLIN,
      contest: { date: '2024-03-19', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'write_in', closesOn: '2024-01-08', closesTime: '16:00' }],
      quote: `${COMMON_PLEAS} … ${PRIMARY_DAY} … ${PRIMARY_WRITE_IN}`,
    },
  ],
};
