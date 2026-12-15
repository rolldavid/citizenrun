// The county offices, circuit court clerk and Commonwealth's attorney on ky_county_partisan, and the
// fiscal court seats on ky_county_quadrennial, that the counties family's fixtures run the rules on,
// with every OfficeRef key the part reads.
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
    schedule: 'ky_county_partisan',
    trackSet: 'ky_county_partisan',
    termYears,
    staggerGroup,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Warren County (21227): its county clerk, elected for four years, and circuit court clerk, for six. */
export const WARREN_COUNTY_CLERK = countyOffice('county-clerk', 'county-clerk', '21227', 'A', 4);
export const WARREN_CIRCUIT_COURT_CLERK = countyOffice(
  'circuit-court-clerk',
  'county-row-other',
  '21227',
  'A',
  6,
);

/** Adair County (21001), a county whose fiscal court has magistrates. */
export const ADAIR_SHERIFF = countyOffice('sheriff', 'sheriff', '21001', 'A', 4);
export const ADAIR_COUNTY_ATTORNEY = countyOffice(
  'county-attorney',
  'district-attorney',
  '21001',
  'A',
  4,
);
export const ADAIR_JAILER = countyOffice('jailer', 'county-row-other', '21001', 'A', 4);
export const ADAIR_PROPERTY_VALUATION_ADMINISTRATOR = countyOffice(
  'property-valuation-administrator',
  'county-assessor',
  '21001',
  'A',
  4,
);
/** Adair County's magistrates: a placeholder seat with no stagger group, on the four-year cycle. */
export const ADAIR_MAGISTRATES: FixtureOffice = {
  ...countyOffice('magistrates', 'county-commission', '21001', null, 4),
  schedule: 'ky_county_quadrennial',
};

/** Boone County (21015), a county whose fiscal court has three commissioners. */
export const BOONE_JUDGE_EXECUTIVE = countyOffice(
  'county-judge-executive',
  'county-executive',
  '21015',
  'A',
  4,
);
export const BOONE_COMMISSIONER: FixtureOffice = {
  ...countyOffice('county-commissioners', 'county-commission', '21015', null, 4),
  schedule: 'ky_county_quadrennial',
};

/** Jefferson County's clerk, on the consolidated local government's unit (21111). */
export const JEFFERSON_COUNTY_CLERK: FixtureOffice = {
  ...countyOffice('jefferson-county-clerk', 'county-clerk', '21111', 'A', 4),
  jurisdictionKind: 'city',
};

/**
 * The Eighth Judicial Circuit's Commonwealth's attorney (Edmonson and Warren counties): a statewide
 * entry on the circuit's county union, elected for six years on the party ballot.
 */
export const COMMONWEALTHS_ATTORNEY_CIRCUIT_8: FixtureOffice = {
  templateKey: 'commonwealths-attorney-circuit-8',
  officeTypeId: 'district-attorney',
  jurisdictionKind: 'state',
  schedule: 'ky_county_partisan',
  trackSet: 'ky_county_partisan',
  termYears: 6,
  staggerGroup: 'A',
  countyGeoid: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** One office of each office type the fixtures exercise, every one elected on the party ballot. */
export const PARTISAN_FIXTURE_OFFICES: readonly FixtureOffice[] = [
  WARREN_COUNTY_CLERK,
  WARREN_CIRCUIT_COURT_CLERK,
  ADAIR_SHERIFF,
  ADAIR_COUNTY_ATTORNEY,
  ADAIR_PROPERTY_VALUATION_ADMINISTRATOR,
  ADAIR_MAGISTRATES,
  BOONE_JUDGE_EXECUTIVE,
];
