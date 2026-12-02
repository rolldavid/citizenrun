// The 2023 general election of municipal, township and school offices, as the Franklin County Board of Elections publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { SCHOOL_BOARD, TOWNSHIP_TRUSTEE } from './offices.ts';

const GENERAL_DAY = "General Election Day ......................................................................................... November 7, 2023";
const FILING = "Filing Deadline for Candidates, Questions and Issues (90 days)............. 4:00 p.m., August 9, 2023";
const WRITE_IN = "Filing Deadline for Write-In Candidates (72 days)* ............................. 4:00 p.m., August 28, 2023";
const GENERAL = { date: '2023-11-07', kind: 'general', party: null } as const;
const TRACKS = [
  { track: 'nonpartisan', closesOn: '2023-08-09', closesTime: '16:00', petitionDue: '2023-08-09' },
  { track: 'write_in', closesOn: '2023-08-28', closesTime: '16:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2023 General Election Schedule",
    url: "https://vote.franklincountyohio.gov/getmedia/5bb429ee-5884-4779-bdfa-d3517b64729a/2023-General-Schedule",
    retrievedOn: '2026-12-02',
    sha256: '80780892dc4fad6eae8ba6bd1ad119806d2895a0ca55d264573c0923d5084858',
  },
  contests: [
    {
      id: 'oh-2023-township-trustee-general',
      office: TOWNSHIP_TRUSTEE,
      year: 2023,
      expect: [GENERAL],
      quote: GENERAL_DAY,
    },
  ],
  cases: [
    {
      id: 'oh-2023-township-trustee',
      office: TOWNSHIP_TRUSTEE,
      contest: GENERAL,
      expect: TRACKS,
      quote: `${GENERAL_DAY} … ${FILING} … ${WRITE_IN} … TOWNSHIPS`,
    },
    {
      id: 'oh-2023-board-of-education',
      office: SCHOOL_BOARD,
      contest: GENERAL,
      expect: TRACKS,
      quote: `${GENERAL_DAY} … ${FILING} … ${WRITE_IN}`,
    },
  ],
};
