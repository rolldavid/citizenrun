// The county offices on co_county_partisan the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  staggerGroup: string | null,
  countyGeoid: string,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'co_county_partisan',
    trackSet: 'co_county_partisan',
    termYears: 4,
    staggerGroup,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Gilpin County (08047), a statutory county with a three-member board of commissioners. */
const GILPIN = '08047';

export const GILPIN_CLERK = countyOffice('county-clerk-and-recorder', 'county-clerk', 'A', GILPIN);

/** One office of each county office type of the fragment, in Gilpin County. */
export const GILPIN_OFFICES: readonly FixtureOffice[] = [
  countyOffice('county-commission', 'county-commission', 'A', GILPIN),
  GILPIN_CLERK,
  countyOffice('county-treasurer', 'county-treasurer', 'A', GILPIN),
  countyOffice('county-assessor', 'county-assessor', 'A', GILPIN),
  countyOffice('sheriff', 'sheriff', 'A', GILPIN),
  countyOffice('county-coroner', 'county-row-other', 'A', GILPIN),
  // The first judicial district (Gilpin and Jefferson counties) anchors on Gilpin County.
  countyOffice('district-attorney-1', 'district-attorney', 'A', GILPIN),
];
