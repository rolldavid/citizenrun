// The county offices and district attorneys on ok_county_partisan that the counties family's
// fixtures run the rules on, with every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
  staggerGroup: string | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'ok_county_partisan',
    trackSet: 'ok_county_partisan',
    termYears: 4,
    staggerGroup,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Oklahoma County (40109): its treasurer and assessor, elected in 2022 and 2026. */
export const OKLAHOMA_COUNTY_TREASURER = countyOffice(
  'county-treasurer',
  'county-treasurer',
  '40109',
  'A',
);
export const OKLAHOMA_COUNTY_ASSESSOR = countyOffice(
  'county-assessor',
  'county-assessor',
  '40109',
  'A',
);

/** Oklahoma County (40109): its county clerk and court clerk, elected in 2024. */
export const OKLAHOMA_COUNTY_CLERK = countyOffice('county-clerk', 'county-clerk', '40109', 'A');
export const OKLAHOMA_COUNTY_COURT_CLERK = countyOffice(
  'court-clerk',
  'county-row-other',
  '40109',
  'A',
);

/** Tulsa County (40143): the commissioners of districts one (2022, 2026) and two (2024). */
export const TULSA_COMMISSIONER_DISTRICT_1 = countyOffice(
  'county-commissioner-district-1',
  'county-commission',
  '40143',
  null,
);
export const TULSA_COMMISSIONER_DISTRICT_2 = countyOffice(
  'county-commissioner-district-2',
  'county-commission',
  '40143',
  null,
);

/** Cimarron County (40025): its sheriff, elected in 2024. */
export const CIMARRON_SHERIFF = countyOffice('sheriff', 'sheriff', '40025', 'A');

function districtAttorney(n: number): FixtureOffice {
  return {
    templateKey: `district-attorney-district-${String(n)}`,
    officeTypeId: 'district-attorney',
    jurisdictionKind: 'state',
    schedule: 'ok_county_partisan',
    trackSet: 'ok_county_partisan',
    termYears: 4,
    staggerGroup: 'A',
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** The district attorneys of District 7 (Oklahoma County) and District 14 (Tulsa County). */
export const DISTRICT_ATTORNEY_7 = districtAttorney(7);
export const DISTRICT_ATTORNEY_14 = districtAttorney(14);

/** One office of each partisan office type the fixtures exercise. */
export const PARTISAN_FIXTURE_OFFICES: readonly FixtureOffice[] = [
  TULSA_COMMISSIONER_DISTRICT_1,
  CIMARRON_SHERIFF,
  DISTRICT_ATTORNEY_7,
  OKLAHOMA_COUNTY_CLERK,
  OKLAHOMA_COUNTY_TREASURER,
  OKLAHOMA_COUNTY_ASSESSOR,
  OKLAHOMA_COUNTY_COURT_CLERK,
];
