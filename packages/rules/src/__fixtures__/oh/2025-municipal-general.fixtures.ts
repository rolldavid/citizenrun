// The 2025 general election of municipal, township and school offices, as the Franklin County Board of Elections publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { SCHOOL_BOARD, TOWNSHIP_TRUSTEE } from './offices.ts';

const GENERAL_DAY = "General Election Day ......................................................................................... November 4, 2025";
const FILING = "Petition Filing Deadline (90 days) ............................................... 4:00 p.m., August 6, 2025";
const WRITE_IN = "Filing Deadline for Write-In Candidates (72 days)* ................. 4:00 p.m., August 25, 2025";
const GENERAL = { date: '2025-11-04', kind: 'general', party: null } as const;
const TRACKS = [
  { track: 'nonpartisan', closesOn: '2025-08-06', closesTime: '16:00', petitionDue: '2025-08-06' },
  { track: 'write_in', closesOn: '2025-08-25', closesTime: '16:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2025 General Election Schedule and Candidate Requirements",
    url: "https://vote.franklincountyohio.gov/getmedia/37b0533a-33db-4581-a04b-141c009568a4/2025-General-Schedule-and-Candidate-Requirements",
    retrievedOn: '2026-12-02',
    sha256: '8ba212ab885456c32c345b8573e4abcd3de088d78ee51f1f969af4a8126758cb',
  },
  contests: [
    {
      id: 'oh-2025-township-trustee-general',
      office: TOWNSHIP_TRUSTEE,
      year: 2025,
      expect: [GENERAL],
      quote: GENERAL_DAY,
    },
  ],
  cases: [
    {
      id: 'oh-2025-township-trustee',
      office: TOWNSHIP_TRUSTEE,
      contest: GENERAL,
      expect: TRACKS,
      quote: `${GENERAL_DAY} … ${FILING} … ${WRITE_IN} … TOWNSHIPS`,
    },
    {
      id: 'oh-2025-board-of-education',
      office: SCHOOL_BOARD,
      contest: GENERAL,
      expect: TRACKS,
      quote: `${GENERAL_DAY} … ${FILING} … ${WRITE_IN}`,
    },
  ],
};
