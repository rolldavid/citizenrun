// The May 2, 2023 special purpose district election: the Secretary of State's calendar, as the
// Beaverhead County election office publishes it. The 65th day before the election, Sunday
// 26 February 2023, is printed as Monday 27 February.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_DISTRICT_TRUSTEE } from './offices.ts';

export const OPENS_2023 =
  'December 8, 2022 145 days before election Candidate Filing Opens for Special Purpose District Elections (excluding conservation districts; see 13-1-502(4)(b)). 13-1-502(1)';
export const CLOSES_2023 =
  'February 6, 2023 85 days before election Candidate Filing Closes at 5pm. 13-1-502(1) Deadline for a candidate to withdraw. 13-1-502(2)';
export const WRITE_IN_2023 =
  'February 27, 2023 65 days before election Write-in candidates must file a declaration of intent by 5pm. 13-1-502(3)';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title:
      'Montana Secretary of State: 2023 Special Purpose District Election Calendar (updated December 2, 2022), published by the Beaverhead County election office',
    url: 'https://beaverheadcountymt.gov/wp-content/uploads/2023/03/2023-SPECIAL-PURPOSE-DISTRICT-ELECTION-CALENDAR.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'fde7921d8902d366a16526221c641f0e0445a1e428b452f7ed53c2bcf6338ec7',
  },
  contests: [
    {
      id: 'mt-2023-contests-fireDistrictTrustee',
      office: FIRE_DISTRICT_TRUSTEE,
      year: 2023,
      expect: [{ date: '2023-05-02', kind: 'general', party: null }],
      quote: 'May 2, 2023 Election Day 13-1-504(1)',
    },
  ],
  cases: [
    {
      id: 'mt-2023-may-fireDistrictTrustee',
      office: FIRE_DISTRICT_TRUSTEE,
      contest: { date: '2023-05-02', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-12-08',
          closesOn: '2023-02-06',
          withdrawalDeadline: '2023-02-06',
        },
        { track: 'write_in', closesOn: '2023-02-27', closesTime: '17:00' },
      ],
      quote: `${OPENS_2023} … ${CLOSES_2023} … ${WRITE_IN_2023}`,
    },
  ],
};
