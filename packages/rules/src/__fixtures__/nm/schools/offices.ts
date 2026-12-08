// The New Mexico board offices the school and education family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** The Lovington Public Schools board of education: five members at large, four-year terms. */
export const LOVINGTON_BOARD: FixtureOffice = {
  templateKey: 'local-school-board-2',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'nm_school_local_election',
  trackSet: 'nm_school_local_nonpartisan',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '35025',
  partisan: false,
  payAnnualCents: 0,
  population: null,
};

/** The San Juan College board: seven members from single-member districts, six-year terms. */
export const SAN_JUAN_COLLEGE_BOARD: FixtureOffice = {
  templateKey: 'san-juan-college-board',
  officeTypeId: 'community-college-board',
  jurisdictionKind: 'school_district',
  schedule: 'nm_school_local_election',
  trackSet: 'nm_school_local_nonpartisan',
  termYears: 6,
  staggerGroup: null,
  countyGeoid: '35045',
  partisan: false,
  payAnnualCents: null,
  population: null,
};
