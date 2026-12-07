// The county offices the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads. County GEOIDs: Hawaii 15001, Honolulu 15003, Kauai 15007, Maui 15009.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  countyGeoid: string,
  termYears: number,
  staggerGroup: string | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet: 'hi_county_nonpartisan',
    termYears,
    staggerGroup,
    countyGeoid,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

export const HAWAII_MAYOR = countyOffice(
  'hawaii-county-mayor',
  'county-executive',
  'hi_county_hawaii',
  '15001',
  4,
  'A',
);
export const HAWAII_PROSECUTOR = countyOffice(
  'hawaii-county-prosecuting-attorney',
  'district-attorney',
  'hi_county_hawaii',
  '15001',
  4,
  'A',
);
/** A by-district office carries no stagger group (PIPE-expand step 10). */
export const HAWAII_COUNCIL = countyOffice(
  'hawaii-county-council',
  'county-commission',
  'hi_county_hawaii',
  '15001',
  2,
  null,
);
export const MAUI_MAYOR = countyOffice(
  'maui-county-mayor',
  'county-executive',
  'hi_county_maui',
  '15009',
  4,
  'A',
);
export const MAUI_COUNCIL_EAST_MAUI = countyOffice(
  'maui-county-council-east-maui',
  'county-commission',
  'hi_county_maui',
  '15009',
  2,
  null,
);
export const KAUAI_MAYOR = countyOffice(
  'kauai-county-mayor',
  'county-executive',
  'hi_county_kauai',
  '15007',
  4,
  'A',
);
export const KAUAI_PROSECUTOR = countyOffice(
  'kauai-county-prosecuting-attorney',
  'district-attorney',
  'hi_county_kauai',
  '15007',
  4,
  'A',
);
export const KAUAI_COUNCIL = countyOffice(
  'kauai-county-council',
  'county-commission',
  'hi_county_kauai',
  '15007',
  2,
  null,
);

/** On the municipal family's government type: the City and County of Honolulu is a `city` unit. */
export const HONOLULU_PROSECUTOR: FixtureOffice = {
  ...countyOffice(
    'honolulu-prosecuting-attorney',
    'district-attorney',
    'hi_county_honolulu',
    '15003',
    4,
    'A',
  ),
  jurisdictionKind: 'city',
};

/** One office of each county office type and each county schedule of the fragment. */
export const COUNTY_OFFICES: readonly FixtureOffice[] = [
  HONOLULU_PROSECUTOR,
  HAWAII_MAYOR,
  HAWAII_PROSECUTOR,
  HAWAII_COUNCIL,
  MAUI_MAYOR,
  MAUI_COUNCIL_EAST_MAUI,
  KAUAI_MAYOR,
  KAUAI_PROSECUTOR,
  KAUAI_COUNCIL,
];
