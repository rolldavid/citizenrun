// The 2026 elections of a justice of the peace and of Supreme Court Justice No. 4, as Beaverhead County's election office publishes their dates (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { JUSTICE_4, JUSTICE_OF_THE_PEACE_BEAVERHEAD } from './offices.ts';

const ELECTIONS = 'Primary Election: June 2, 2026 General Election: November 3, 2026';
const FILING =
  'First Day to File: Tuesday, February 17th, 2026 Last Day to File: Wednesday, March 4th, 2026 at 5:00pm';
const WRITE_IN =
  'Write-in Candidate Deadline (Primary): March 4th, 2026 at 5:00pm (local government candidate) Write-in Candidate Deadline (General): August 5th, 2026 at 5:000pm (local government candidate)';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title: 'Beaverhead County Election Office, 2026 Candidate Filing Information',
    url: 'https://beaverheadcountymt.gov/wp-content/uploads/2026/02/2026CountyCandidateFilingInformationFederalElections.pdf',
    retrievedOn: '2026-12-07',
    sha256: '7f015152f27430fc9932b915aed1c063d86b186a1f7f54085714f058e3ed58f1',
  },
  contests: [
    {
      id: 'mt-2026-justice-of-the-peace',
      office: JUSTICE_OF_THE_PEACE_BEAVERHEAD,
      year: 2026,
      expect: [
        { date: '2026-06-02', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${ELECTIONS} … JUSTICE OF THE PEACE 4 Year Term`,
    },
    {
      id: 'mt-2026-justice-4',
      office: JUSTICE_4,
      year: 2026,
      expect: [
        { date: '2026-06-02', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'mt-2026-justice-of-the-peace-filing',
      office: JUSTICE_OF_THE_PEACE_BEAVERHEAD,
      contest: { date: '2026-06-02', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-02-17',
          closesOn: '2026-03-04',
          closesTime: '17:00',
        },
        { track: 'write_in', closesOn: '2026-03-04', closesTime: '17:00' },
      ],
      quote: `${ELECTIONS} ${FILING} ${WRITE_IN}`,
    },
    {
      id: 'mt-2026-justice-of-the-peace-write-in-general',
      office: JUSTICE_OF_THE_PEACE_BEAVERHEAD,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-08-05', closesTime: '17:00' }],
      quote: WRITE_IN,
    },
    {
      id: 'mt-2026-justice-4-filing',
      office: JUSTICE_4,
      contest: { date: '2026-06-02', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-02-17',
          closesOn: '2026-03-04',
          closesTime: '17:00',
        },
      ],
      quote: `${ELECTIONS} ${FILING}`,
    },
  ],
};
