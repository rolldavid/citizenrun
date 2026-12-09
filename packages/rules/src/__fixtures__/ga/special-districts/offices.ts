// The Georgia special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** Decatur County's elected supervisor of the Flint River Soil and Water Conservation District. */
export const FLINT_RIVER_DECATUR: FixtureOffice = {
  templateKey: 'flint-river-swcd-decatur-supervisor',
  officeTypeId: 'soil-water-conservation-board',
  jurisdictionKind: 'special_district',
  schedule: 'ga_district_swcd',
  trackSet: 'ga_district_swcd_petition',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: 0,
  population: null,
};

/** Baker County's elected supervisor of the same district. */
export const FLINT_RIVER_BAKER: FixtureOffice = {
  ...FLINT_RIVER_DECATUR,
  templateKey: 'flint-river-swcd-baker-supervisor',
};
