// The Minnesota county offices the counties family's fixtures run the rules on, with every
// OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['contests'][number]['office'];

function office(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  staggerGroup: string | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet: 'mn_county_nonpartisan',
    termYears: 4,
    staggerGroup,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

/** A county officer of Minn. Stat. 382.01, elected every fourth year from 1918. */
export const COUNTY_SHERIFF = office('county-sheriff', 'sheriff', 'mn_county_officers', 'A');
/** A county board member, whose district's years its county board sets (Minn. Stat. 375.025). */
export const COUNTY_COMMISSIONER = office(
  'county-commissioner',
  'county-commission',
  'mn_county_commission',
  null,
);
