// The county offices the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads. Hillsborough County (33011) elects every office for two years; Rockingham (33015)
// and Coos (33007) elect their officers for four.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  termYears: number | null,
  countyGeoid = '33011',
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet: 'nh_county_partisan',
    termYears,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const COMMISSIONERS = countyOffice(
  'hillsborough-commissioners',
  'county-commission',
  'nh_county_biennial',
  2,
);
export const SHERIFF = countyOffice('sheriff', 'sheriff', 'nh_county_biennial', 2);
export const COUNTY_ATTORNEY = countyOffice(
  'county-attorney',
  'district-attorney',
  'nh_county_biennial',
  2,
);
export const COUNTY_TREASURER = countyOffice(
  'county-treasurer',
  'county-treasurer',
  'nh_county_biennial',
  2,
);
export const REGISTER_OF_DEEDS = countyOffice(
  'register-of-deeds',
  'county-row-other',
  'nh_county_biennial',
  2,
);

/** One office of each county office type of the fragment, in Hillsborough County. */
export const COUNTY_OFFICES: readonly FixtureOffice[] = [
  COMMISSIONERS,
  SHERIFF,
  COUNTY_ATTORNEY,
  COUNTY_TREASURER,
  REGISTER_OF_DEEDS,
];

export const ROCKINGHAM_SHERIFF = countyOffice(
  'rockingham-sheriff',
  'sheriff',
  'nh_county_four_year',
  4,
  '33015',
);
export const COOS_SHERIFF = countyOffice('coos-sheriff', 'sheriff', 'nh_county_four_year', 4, '33007');

/** A commissioner district of a county whose commissioners rotate four- and two-year terms. */
export function rotatingDistrict(county: string, district: number, countyGeoid: string): FixtureOffice {
  return countyOffice(
    `${county}-commissioner-district-${String(district)}`,
    'county-commission',
    'nh_county_commission',
    null,
    countyGeoid,
  );
}
