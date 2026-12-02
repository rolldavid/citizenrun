// The charter county councils on oh_county_charter the counties family's fixtures run the rules on,
// with every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['contests'][number]['office'];

function council(templateKey: string, countyGeoid: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId: 'county-commission',
    jurisdictionKind: 'county',
    schedule: 'oh_county_charter',
    trackSet: 'oh_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const CUYAHOGA_COUNCIL_DISTRICT_1 = council('cuyahoga-council-district-1', '39035');
export const CUYAHOGA_COUNCIL_DISTRICT_2 = council('cuyahoga-council-district-2', '39035');
export const CUYAHOGA_COUNCIL_DISTRICT_10 = council('cuyahoga-council-district-10', '39035');
export const CUYAHOGA_COUNCIL_DISTRICT_11 = council('cuyahoga-council-district-11', '39035');
export const SUMMIT_COUNCIL_DISTRICT = council('summit-council-district', '39153');
