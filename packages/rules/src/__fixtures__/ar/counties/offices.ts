// The county and township offices on ar_county_partisan, and the prosecuting attorney on
// ar_county_prosecutor, that the counties family's fixtures run the rules on, with every OfficeRef
// key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
  staggerGroup: string | null,
  termYears: number,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'ar_county_partisan',
    trackSet: 'ar_county_partisan',
    termYears,
    staggerGroup,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Pulaski County (05119): its county judge and sheriff, elected for four years. */
export const PULASKI_COUNTY_JUDGE = countyOffice(
  'county-judge',
  'county-executive',
  '05119',
  'A',
  4,
);
export const PULASKI_SHERIFF = countyOffice('sheriff', 'sheriff', '05119', 'A', 4);

/** Craighead County (05031): a justice of the peace on its thirteen-member quorum court. */
export const CRAIGHEAD_JUSTICE_OF_THE_PEACE = countyOffice(
  'justices-of-the-peace-13',
  'county-commission',
  '05031',
  null,
  2,
);

/** Baxter County (05005): its treasurer. */
export const BAXTER_TREASURER = countyOffice('treasurer', 'county-treasurer', '05005', 'A', 4);

/** Calhoun County (05013): its assessor, circuit clerk and coroner. */
export const CALHOUN_ASSESSOR = countyOffice('assessor', 'county-assessor', '05013', 'A', 4);
export const CALHOUN_CIRCUIT_CLERK = countyOffice(
  'circuit-clerk',
  'county-row-other',
  '05013',
  'A',
  4,
);
export const CALHOUN_CORONER = countyOffice('coroner', 'county-row-other', '05013', 'A', 4);

/**
 * Calhoun County (05013): its county clerk, a placeholder seat with no stagger group, elected in
 * the four-year cycle of the county offices.
 */
export const CALHOUN_COUNTY_CLERK: FixtureOffice = {
  ...countyOffice('county-clerk', 'county-clerk', '05013', null, 4),
  schedule: 'ar_county_quadrennial',
};

/**
 * The Sixth Judicial District's prosecuting attorney (Perry and Pulaski counties): a statewide entry
 * on the district's county union, elected for four years on the nonpartisan ballot.
 */
export const PROSECUTOR_DISTRICT_6: FixtureOffice = {
  templateKey: 'prosecuting-attorney-district-6',
  officeTypeId: 'district-attorney',
  jurisdictionKind: 'state',
  schedule: 'ar_county_prosecutor',
  trackSet: 'ar_county_prosecutor',
  termYears: 4,
  staggerGroup: 'A',
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** One office of each partisan county office type the fixtures exercise. */
export const PARTISAN_FIXTURE_OFFICES: readonly FixtureOffice[] = [
  PULASKI_COUNTY_JUDGE,
  PULASKI_SHERIFF,
  CRAIGHEAD_JUSTICE_OF_THE_PEACE,
  BAXTER_TREASURER,
  CALHOUN_ASSESSOR,
  CALHOUN_CIRCUIT_CLERK,
];
