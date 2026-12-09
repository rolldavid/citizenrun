// The Maricopa County School Superintendent's timetable of the November 3, 2026 governing board
// elections (revised February 20, 2026).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

const OPENS = '6/6/2026 E -150 First day for Candidates to file with MCSS (June 8th) 16-311 (B)';
const CLOSES = '7/6/2026 E -120 Deadline for Candidates to file with MCSS - 5:00 PM 16-311 (B)';
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title:
      'Maricopa County School Superintendent, Timetable: School Jurisdictional Governing Board Elections, November 3, 2026 (revised 2/20/2026)',
    url: 'https://schoolsup.org/s/2026-Governing-Board-Election-Calendar-022026.pdf',
    retrievedOn: '2026-12-08',
    sha256: '60b9ea294c21ee80e5244614e101a50b8185c443861e8f75b0b2fc2c596bcd5a',
  },
  contests: [
    {
      id: 'az-2026-school-board',
      office: SCHOOL_BOARD,
      year: 2026,
      expect: [GENERAL],
      quote: '11/3/2026 E 0 ELECTION DAY 16-204 (B) / 225',
    },
  ],
  cases: [
    {
      id: 'az-2026-school-board-nomination',
      office: SCHOOL_BOARD,
      contest: GENERAL,
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-06-06',
          closesOn: '2026-07-06',
          closesTime: '17:00',
        },
      ],
      quote: `${OPENS} … ${CLOSES}`,
    },
    {
      id: 'az-2026-school-board-write-in',
      office: SCHOOL_BOARD,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2026-07-20' }],
      quote: '7/20/2026 E -106 Deadline to file as a Write-In Candidate 16-312 (B)(2)',
    },
  ],
};
