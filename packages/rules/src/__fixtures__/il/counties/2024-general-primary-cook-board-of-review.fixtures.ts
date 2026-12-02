// The March 19, 2024 primary in Cook County lists the Board of Review's third district only: the
// first and second districts are not elected in 2024.
import type { RulesFixture } from '../../../types.ts';
import { COOK_BOARD_OF_REVIEW_1, COOK_BOARD_OF_REVIEW_2 } from './offices.ts';

const THIRD_ONLY =
  'Tuesday, March 19, 2024 – Primary Election Important Dates & Signature Requirements … Cook County Board of Review Commissioner District Democratic Republican Libertarian 3rd District';

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'Cook County Clerk: Tuesday, March 19, 2024 – Primary Election, Important Dates & Signature Requirements',
    url: 'https://www.cookcountyclerkil.gov/sites/default/files/pdfs/March%202024%20Important%20Dates%20Handout%20&%20Signature%20Requirements.pdf',
    retrievedOn: '2026-12-02',
    sha256: '3cecc73688534f2fd83d26ac89c66689b6744cece71e263ffe2ed36eb9e6b62c',
  },
  contests: [
    {
      id: 'il-2024-cook-board-of-review-1-no-contest',
      office: COOK_BOARD_OF_REVIEW_1,
      year: 2024,
      expect: [],
      quote: THIRD_ONLY,
    },
    {
      id: 'il-2024-cook-board-of-review-2-no-contest',
      office: COOK_BOARD_OF_REVIEW_2,
      year: 2024,
      expect: [],
      quote: THIRD_ONLY,
    },
  ],
  cases: [],
};
