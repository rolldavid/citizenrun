// The May 7, 2024 school and special purpose district election, as the Lake County election office
// lists its past elections.
import type { RulesFixture } from '../../../types.ts';
import { WATER_SEWER_DIRECTOR } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title: 'Lake County Election Department: Candidate Filing Information (elections list)',
    url: 'https://www.lakemt.gov/175/Candidate-Filing-Information',
    retrievedOn: '2026-12-07',
    sha256: '4ddb323ee483a4ba46d3acc228a153b9572641b11d4fb7d15ea5f2d21b2039af',
  },
  contests: [
    {
      id: 'mt-2024-contests-waterSewerDirector',
      office: WATER_SEWER_DIRECTOR,
      year: 2024,
      expect: [{ date: '2024-05-07', kind: 'general', party: null }],
      quote: 'May 7, 2024 School/Special Purpose District Election',
    },
  ],
  cases: [],
};
