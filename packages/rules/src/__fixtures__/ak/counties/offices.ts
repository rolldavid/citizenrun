// The borough and unified-municipality offices the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

const ANCHORAGE = '02020';
const JUNEAU = '02110';
const FAIRBANKS = '02090';
const MATSU = '02170';

function office(
  templateKey: string,
  officeTypeId: string,
  jurisdictionKind: 'county' | 'city',
  countyGeoid: string,
  schedule: string,
  staggerGroup: string | null,
  termYears: number,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind,
    schedule,
    trackSet: schedule,
    termYears,
    staggerGroup,
    countyGeoid,
    partisan: null,
    payAnnualCents: null,
    population: null,
  };
}

/** An Anchorage Assembly member: by district, so no stagger group. */
export const ANCHORAGE_ASSEMBLY = office(
  'anchorage-assembly',
  'county-commission',
  'city',
  ANCHORAGE,
  'ak_county_anchorage',
  null,
  3,
);
/** The Mayor of Anchorage: elected in 2024 and every third year. */
export const ANCHORAGE_MAYOR = office(
  'anchorage-mayor',
  'county-executive',
  'city',
  ANCHORAGE,
  'ak_county_anchorage',
  'A',
  3,
);
/** The City and Borough of Juneau's Assembly members, elected at large in part each year. */
export const JUNEAU_ASSEMBLY = office(
  'juneau-assembly',
  'county-commission',
  'city',
  JUNEAU,
  'ak_county_regular',
  null,
  3,
);
/** The Fairbanks North Star Borough Assembly, elected at large in part each year. */
export const FAIRBANKS_ASSEMBLY: FixtureOffice = {
  ...office(
    'fairbanks-north-star-borough-assembly',
    'county-commission',
    'county',
    FAIRBANKS,
    'ak_county_fairbanks',
    null,
    3,
  ),
  partisan: false,
};
/** A Matanuska-Susitna Borough Assembly member: by district. */
export const MATSU_ASSEMBLY = office(
  'matanuska-susitna-borough-assembly',
  'county-commission',
  'county',
  MATSU,
  'ak_county_matsu',
  null,
  4,
);
