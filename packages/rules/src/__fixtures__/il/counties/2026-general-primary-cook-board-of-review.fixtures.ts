// The March 17, 2026 primary in Cook County lists the Board of Review's first and second districts
// only: the third district is not elected in 2026.
import type { RulesFixture } from '../../../types.ts';
import { COOK_BOARD_OF_REVIEW_3 } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'Cook County Clerk: Important Dates for the March 17, 2026, Primary Election (updated 7/31/2025)',
    url: 'https://www.cookcountyclerkil.gov/sites/default/files/pdfs/important-dates-and-signature-requirements-handout_031726_updated073125.pdf',
    retrievedOn: '2026-12-02',
    sha256: '9f5b566446ddf6991d75d8e4e16fc89b69ea4195543109c11be2a5c02ce94932',
  },
  contests: [
    {
      id: 'il-2026-cook-board-of-review-3-no-contest',
      office: COOK_BOARD_OF_REVIEW_3,
      year: 2026,
      expect: [],
      quote:
        'Important Dates for the March 17, 2026, Primary Election … Cook County Board of Review District Democratic Republican Libertarian 1st District 4,941 2,920 622 2nd District 5,392 2,920 622',
    },
  ],
  cases: [],
};
