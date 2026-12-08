// The court offices New York's courts fixtures run the module on, as data/templates/ny/courts.yaml
// writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** The Supreme Court of the Eighth Judicial District, nominated by convention (Election Law § 6-106). */
export const SUPREME_COURT_EIGHTH: FixtureOffice = {
  templateKey: 'supreme-court-jd-8',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: true,
  population: null,
  staggerGroup: null,
  payAnnualCents: null,
  termYears: 14,
  schedule: 'ny_court_general',
  trackSet: 'ny_court_convention',
};

/** The County Court of Erie County: five judges (Judiciary Law § 182), on the county type. */
export const ERIE_COUNTY_COURT: FixtureOffice = {
  templateKey: 'county-court-five',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '36029',
  partisan: true,
  population: 950622,
  staggerGroup: null,
  payAnnualCents: null,
  termYears: 10,
  schedule: 'ny_court_primary_general',
  trackSet: 'ny_court_designating',
};
