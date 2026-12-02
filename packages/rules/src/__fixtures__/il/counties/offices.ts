// The Cook County offices on il_county_cook_general the counties family's fixtures run the rules
// on, with every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['contests'][number]['office'];

function cookOffice(templateKey: string, officeTypeId: string, termYears: number | null): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'il_county_cook_general',
    trackSet: 'il_established_party',
    termYears,
    staggerGroup: null,
    countyGeoid: '17031',
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const COOK_COUNTY_BOARD = cookOffice('cook-county-board', 'county-commission', 4);
export const COOK_BOARD_OF_REVIEW_1 = cookOffice('cook-board-of-review-1', 'board-of-review', null);
export const COOK_BOARD_OF_REVIEW_2 = cookOffice('cook-board-of-review-2', 'board-of-review', null);
export const COOK_BOARD_OF_REVIEW_3 = cookOffice('cook-board-of-review-3', 'board-of-review', null);
