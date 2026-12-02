// The 2021 general election of municipal, township and school offices, as the Franklin County Board of Elections publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { SCHOOL_BOARD, TOWNSHIP_TRUSTEE } from './offices.ts';

const GENERAL_DAY = "General Election Day ......................................................................................... November 2, 2021";
const FILING = "Filing Deadline for Candidates, Questions and Issues (90 days)............. 4:00 p.m., August 4, 2021";
const WRITE_IN = "Filing Deadline for Write-In Candidates (72 days)* ............................. 4:00 p.m., August 23, 2021";
const GENERAL = { date: '2021-11-02', kind: 'general', party: null } as const;
const TRACKS = [
  { track: 'nonpartisan', closesOn: '2021-08-04', closesTime: '16:00', petitionDue: '2021-08-04' },
  { track: 'write_in', closesOn: '2021-08-23', closesTime: '16:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2021 General Election Schedule",
    url: "https://vote.franklincountyohio.gov/getmedia/be50aed2-2627-441d-81c3-1d433678a43f/2021-General-Schedule",
    retrievedOn: '2026-12-02',
    sha256: 'c0bb3264a10bda34e317aeb2f3a90d12584de90fed03d25660a0f1b9a36f8ea8',
  },
  contests: [
    {
      id: 'oh-2021-township-trustee-general',
      office: TOWNSHIP_TRUSTEE,
      year: 2021,
      expect: [GENERAL],
      quote: GENERAL_DAY,
    },
  ],
  cases: [
    {
      id: 'oh-2021-township-trustee',
      office: TOWNSHIP_TRUSTEE,
      contest: GENERAL,
      expect: TRACKS,
      quote: `${GENERAL_DAY} … ${FILING} … ${WRITE_IN} … TOWNSHIPS`,
    },
    {
      id: 'oh-2021-board-of-education',
      office: SCHOOL_BOARD,
      contest: GENERAL,
      expect: TRACKS,
      quote: `${GENERAL_DAY} … ${FILING} … ${WRITE_IN}`,
    },
  ],
};
