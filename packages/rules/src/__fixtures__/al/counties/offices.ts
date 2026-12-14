// The county offices and the district attorney the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads. The calendars are statewide; the county offices are Mobile
// County's (01097), the tax collector Tuscaloosa County's (01125) and the district attorney the
// thirteenth judicial circuit's.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

const MOBILE = '01097';

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  staggerGroup: string | null,
  termYears: number | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'al_county_partisan',
    trackSet: 'al_county_partisan',
    termYears,
    staggerGroup,
    countyGeoid: MOBILE,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** The county commission, whose size each county's local act sets (the placeholder entry). */
export const COMMISSION = countyOffice('county-commission', 'county-commission', null, null);
export const SHERIFF = countyOffice('sheriff', 'sheriff', 'A', 4);
export const CORONER = countyOffice('coroner', 'county-row-other', 'A', 4);
export const REVENUE_COMMISSIONER = countyOffice(
  'revenue-commissioner',
  'county-assessor',
  'A',
  6,
);
export const TAX_COLLECTOR: FixtureOffice = {
  ...countyOffice('tax-collector', 'county-treasurer', 'A', 6),
  countyGeoid: '01125',
};

/** The thirteenth circuit's district attorney: a statewide entry on the circuit's county union. */
export const DA_13: FixtureOffice = {
  templateKey: 'district-attorney-circuit-13',
  officeTypeId: 'district-attorney',
  jurisdictionKind: 'state',
  schedule: 'al_county_partisan',
  trackSet: 'al_county_circuit',
  termYears: 6,
  staggerGroup: 'A',
  countyGeoid: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** One office of each office type of the fragment. */
export const FRAGMENT_OFFICES: readonly FixtureOffice[] = [
  COMMISSION,
  SHERIFF,
  DA_13,
  REVENUE_COMMISSIONER,
  TAX_COLLECTOR,
  CORONER,
];
