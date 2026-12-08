// The November 8, 2022 election of soil and water conservation district supervisors, from the
// State Soil and Water Conservation Commission's election questions and answers of 2022 (a Wayback
// Machine copy of its own page, capture 20220412223952, D-955: the page now carries the 2026 text).
import type { RulesFixture } from '../../../types.ts';
import { FLINT_RIVER_DECATUR } from './offices.ts';

const CONTEST = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title:
      'Georgia Soil and Water Conservation Commission: District Supervisor Elections FAQ, last updated 01/25/2022 (web.archive.org capture 20220412223952)',
    url: 'https://gaswcc.georgia.gov/document/document/election-faq-sheet/download',
    retrievedOn: '2026-12-08',
    sha256: 'fc473bf23a8043b0f18e332e5fd08cfacaea792eec829d34198df07971881610',
  },
  contests: [
    {
      id: 'ga-2022-contests-flintRiverDecatur',
      office: FLINT_RIVER_DECATUR,
      year: 2022,
      expect: [CONTEST],
      quote:
        'Notices of Election will be published in the newspaper in mid-February announcing the election to be held November 8, 2022.',
    },
  ],
  cases: [
    {
      id: 'ga-2022-swcd-flintRiverDecatur-petition',
      office: FLINT_RIVER_DECATUR,
      contest: CONTEST,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2022-03-11',
          closesTime: '12:00',
          petitionDue: '2022-03-11',
        },
      ],
      quote:
        'You must return your petition to your county’s Election Superintendent no later than 12:00 noon on March 11th.',
    },
  ],
};
