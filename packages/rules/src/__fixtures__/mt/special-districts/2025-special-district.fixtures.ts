// The May 6, 2025 special purpose district election: the Secretary of State's calendar (updated
// November 15, 2024), as the Legislature's State Administration and Veterans' Affairs Interim
// Committee publishes it. The 65th day before the election, Sunday 2 March 2025, is printed as
// Monday 3 March with a mark citing 1-1-307. The election came before Chapter 643 of 2025.
import type { RulesFixture } from '../../../types.ts';
import { RESORT_AREA_DIRECTOR } from './offices.ts';

export const OPENS_2025 =
  'December 12, 2024 145 days before election Candidate Filing Opens for Special Purpose District Elections (excluding conservation districts; see 13-1-502(4)(b)). 13-1-502(1)';
export const CLOSES_2025 =
  'February 10, 2025 85 days before election Candidate Filing Closes at 5pm. 13-1-502(1) Deadline for a candidate to withdraw. 13-1-502(2)';
export const WRITE_IN_2025 =
  'March 3, 2025 65 days before election* Write-in candidates must file a declaration of intent by 5pm. 13-1-502(3)';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title:
      'Montana Secretary of State: 2025 Special Purpose District Election Calendar (updated November 15, 2024), Montana Legislature interim committee materials, September 25, 2025',
    url: 'https://archive.legmt.gov/content/Committees/Interim/2025-2026/SAVA/9.25.2025/3.3-2425-Special-Purpose-District-Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'e1c4f7136848a66011530eea0510a856d4551378a532403da540675b8b64d887',
  },
  contests: [
    {
      id: 'mt-2025-contests-resortAreaDirector',
      office: RESORT_AREA_DIRECTOR,
      year: 2025,
      expect: [{ date: '2025-05-06', kind: 'general', party: null }],
      quote: 'May 6, 2025 Election Day 13-1-504(1)',
    },
  ],
  cases: [
    {
      id: 'mt-2025-may-resortAreaDirector',
      office: RESORT_AREA_DIRECTOR,
      contest: { date: '2025-05-06', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-12-12',
          closesOn: '2025-02-10',
          withdrawalDeadline: '2025-02-10',
        },
        { track: 'write_in', closesOn: '2025-03-03', closesTime: '17:00' },
      ],
      quote: `${OPENS_2025} … ${CLOSES_2025} … ${WRITE_IN_2025}`,
    },
  ],
};
