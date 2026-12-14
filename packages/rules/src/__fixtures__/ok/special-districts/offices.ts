// The Oklahoma special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A fire protection district's director: the statute's three-member board, six-year terms. */
export const FIRE_DIRECTOR: FixtureOffice = {
  templateKey: 'fire-protection-district-directors',
  officeTypeId: 'fire-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'ok_district_fire',
  trackSet: 'ok_district_fire',
  termYears: 6,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A conservation district's elected director of position 1, 2 or 3: one seat, three-year terms. */
export function conservationDirector(position: 1 | 2 | 3): FixtureOffice {
  return {
    templateKey: `conservation-district-director-position-${String(position)}`,
    officeTypeId: 'soil-water-conservation-board',
    jurisdictionKind: 'special_district',
    schedule: 'ok_district_conservation',
    trackSet: 'ok_district_conservation',
    termYears: 3,
    staggerGroup: null,
    countyGeoid: null,
    partisan: null,
    payAnnualCents: null,
    population: null,
  };
}
