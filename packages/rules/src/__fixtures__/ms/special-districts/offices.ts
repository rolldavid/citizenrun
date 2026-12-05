// The Mississippi special-district offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

function leveeCommissioner(templateKey: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId: 'water-district-board',
    jurisdictionKind: 'special_district',
    schedule: 'ms_district_levee',
    trackSet: 'ms_district_levee_petition',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: null,
    payAnnualCents: null,
    population: null,
  };
}

/** The Washington County commissioners of the Mississippi Levee District, one elected every two years. */
export const WASHINGTON_LEVEE_COMMISSIONERS = leveeCommissioner(
  'mississippi-levee-washington-commissioners',
);

/** The Issaquena County commissioner of the Mississippi Levee District. */
export const ISSAQUENA_LEVEE_COMMISSIONER = leveeCommissioner(
  'mississippi-levee-issaquena-commissioner',
);

/** The Sharkey County commissioner of the Mississippi Levee District. */
export const SHARKEY_LEVEE_COMMISSIONER = leveeCommissioner(
  'mississippi-levee-sharkey-commissioner',
);

/** The Coahoma County commissioners of the Yazoo-Mississippi Delta Levee District, nominated at party primaries. */
export const COAHOMA_YMD_LEVEE_COMMISSIONERS: FixtureOffice = {
  templateKey: 'yazoo-mississippi-delta-levee-coahoma-commissioners',
  officeTypeId: 'water-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'ms_district_ymd_levee',
  trackSet: 'ms_district_ymd_levee_partisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
};
