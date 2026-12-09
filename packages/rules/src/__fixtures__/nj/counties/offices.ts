// The county office the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads: Bergen County's Board of County Commissioners, seven members elected at large to
// staggered three-year terms, so part of the board is elected at every general election.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

/** Bergen County's commissioners (34003), on the fragment's `county-commission-bergen` entry. */
export const BERGEN_COMMISSIONERS: FixtureOffice = {
  templateKey: 'county-commission-bergen',
  officeTypeId: 'county-commission',
  jurisdictionKind: 'county',
  schedule: 'nj_county_annual',
  trackSet: 'nj_county_partisan',
  termYears: 3,
  staggerGroup: null,
  countyGeoid: '34003',
  partisan: true,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};

/** One office of each county office type the fixtures file on. */
export const NJ_COUNTY_OFFICES: readonly FixtureOffice[] = [BERGEN_COMMISSIONERS];
