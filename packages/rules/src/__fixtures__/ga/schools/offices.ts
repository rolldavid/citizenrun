// The Georgia school offices the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/**
 * The Fulton County Board of Education, elected by district in the nonpartisan election held with
 * the general primary: a fixture office carrying the result-derived cycle (D-942) of a board with
 * seats on every even-year nonpartisan ballot, as the county's 2026 nonpartisan sample ballot
 * shows districts 2, 5, 6 and 7 up.
 */
export const FULTON_BOARD: FixtureOffice = {
  templateKey: 'fulton-county-board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'ga_school_nonpartisan',
  trackSet: 'ga_school_nonpartisan',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '13121',
  partisan: false,
  payAnnualCents: null,
  population: null,
  derivedCycle: {
    first: 2022,
    every: 2,
    citation: {
      citation: 'Fulton County Elections, May 19, 2026 General Primary Nonpartisan Sample Ballot',
      sourceUrl:
        'https://www.fultoncountyga.gov/-/media/2026-Election/May-19-Election/Non-Partisan-Sample-Ballot-4212026-v2.pdf',
      quote: 'For County Board of Education District 5',
      validFrom: '2022-01-01',
      validTo: null,
    },
  },
};

/** The State School Superintendent: a partisan state office on the ballot of 2022 and 2026. */
export const SUPERINTENDENT: FixtureOffice = {
  templateKey: 'state-school-superintendent',
  officeTypeId: 'state-education-board',
  jurisdictionKind: 'state',
  schedule: 'ga_school_superintendent',
  trackSet: 'ga_school_partisan',
  termYears: null,
  staggerGroup: null,
  countyGeoid: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};
