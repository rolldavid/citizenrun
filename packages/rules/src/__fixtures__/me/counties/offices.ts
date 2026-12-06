// The county offices the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
  schedule = 'me_county_term',
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet: 'me_county_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

function nonpartisan(office: FixtureOffice): FixtureOffice {
  return { ...office, trackSet: 'me_county_nonpartisan', partisan: false };
}

// Cumberland County (23005).
export const CUMBERLAND_DISTRICT_1 = countyOffice(
  'cumberland-commissioner-district-1',
  'county-commission',
  '23005',
  'me_county_commission',
);
export const CUMBERLAND_DISTRICT_3 = countyOffice(
  'cumberland-commissioner-district-3',
  'county-commission',
  '23005',
  'me_county_commission',
);
export const CUMBERLAND_SHERIFF = countyOffice('sheriff', 'sheriff', '23005');

/** One office of each partisan county office type of the fragment, in Cumberland County. */
export const CUMBERLAND_OFFICES: readonly FixtureOffice[] = [
  CUMBERLAND_DISTRICT_1,
  CUMBERLAND_SHERIFF,
  countyOffice('district-attorney-prosecutorial-district-2', 'district-attorney', '23005'),
  countyOffice('county-treasurer', 'county-treasurer', '23005'),
  countyOffice('register-of-deeds', 'county-row-other', '23005'),
];

// Somerset County (23025): its county officers but the district attorney are non-partisan.
export const SOMERSET_SHERIFF = nonpartisan(countyOffice('somerset-sheriff', 'sheriff', '23025'));
export const SOMERSET_DISTRICT_1 = nonpartisan(
  countyOffice(
    'somerset-commissioner-district-1',
    'county-commission',
    '23025',
    'me_county_commission',
  ),
);

// Franklin County (23007): five districts from 5 November 2024.
export const FRANKLIN_DISTRICT_1 = countyOffice(
  'franklin-commissioner-district-1',
  'county-commission',
  '23007',
  'me_county_commission',
);
export const FRANKLIN_DISTRICT_4 = countyOffice(
  'franklin-commissioner-district-4',
  'county-commission',
  '23007',
  'me_county_commission',
);

// Knox County (23013): its budget committee is non-partisan.
export const KNOX_BUDGET_DISTRICT_1 = nonpartisan(
  countyOffice('knox-budget-committee-district-1', 'county-row-other', '23013'),
);
export const KNOX_BUDGET_DISTRICT_2 = nonpartisan(
  countyOffice('knox-budget-committee-district-2', 'county-row-other', '23013'),
);
export const AROOSTOOK_FINANCE = nonpartisan(
  countyOffice('aroostook-finance-committee', 'county-row-other', '23003'),
);
