// The 2024 and 2025 local elections calendars of the Secretary of State's County, City, and District
// Candidate Manual (January 2024), as the Columbia County elections office publishes it: the 2024
// general election and the May 20, 2025 regular district election with its filing deadline.
import type { RulesFixture } from '../../../types.ts';
import { PUD_DIRECTOR, WATER_COMMISSIONER } from './offices.ts';

const MAY_2025 = { date: '2025-05-20', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'Oregon Secretary of State: County, City, and District Candidate Manual (2024), published by Columbia County',
    url: 'https://columbiacountyor.gov/media/Election/Manuals/CANDIDATEcounty-city-district-candidates_1-2024.pdf',
    retrievedOn: '2026-12-09',
    sha256: '77a03b582c7d41ba65b08aaa15374ae748726659cb4448066c694808d75dd57a',
  },
  contests: [
    {
      id: 'or-2024-contests-pudDirector',
      office: PUD_DIRECTOR,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote:
        '2024 Local Elections Calendar Last day for March 12 Primary Election May 21 August 27 General Election November 5',
    },
    {
      id: 'or-2025-contests-waterCommissioner',
      office: WATER_COMMISSIONER,
      year: 2025,
      expect: [MAY_2025],
      quote: '2025 Local Elections Calendar Last day for March 11 May 20 August 26 November 4',
    },
  ],
  cases: [
    {
      id: 'or-2025-may-waterCommissioner',
      office: WATER_COMMISSIONER,
      contest: MAY_2025,
      expect: [{ track: 'nonpartisan', closesOn: '2025-03-20' }],
      quote:
        'Candidates to file with County Elections Official → verified signatures or $10 filing fee (ORS 255.235) January 9 March 20 June 26 September 4',
    },
  ],
};
