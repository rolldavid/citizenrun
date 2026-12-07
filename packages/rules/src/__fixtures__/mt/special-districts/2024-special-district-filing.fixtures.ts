// The May 2024 special district elections: the Beaverhead County election administrator's notice
// of candidate filing, dated December 7, 2023.
import type { RulesFixture } from '../../../types.ts';
import { WATER_SEWER_DIRECTOR } from './offices.ts';

export const FILING_2024 =
  'Candidate filing for the May 2024 Special District Elections opens on Thursday, December 14, 2023 and closes on Monday, February 12, 2024 at 5:00 PM.';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title:
      'Beaverhead County Elections Office: Notice of Candidate Filing for School and Special District Elections (signed December 7, 2023)',
    url: 'https://beaverheadcountymt.gov/department-template/',
    retrievedOn: '2026-12-07',
    sha256: 'a2933c1111e19d7050e251222ad61a57b68090ca98be390e1fbc0eab0422aea2',
  },
  contests: [],
  cases: [
    {
      id: 'mt-2024-may-waterSewerDirector',
      office: WATER_SEWER_DIRECTOR,
      contest: { date: '2024-05-07', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2023-12-14', closesOn: '2024-02-12' }],
      quote: FILING_2024,
    },
  ],
};
