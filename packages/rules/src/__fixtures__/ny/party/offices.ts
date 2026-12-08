// The New York party office the fixtures run the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/**
 * A Republican county committee seat in Erie County, filed with the county board of elections. It
 * carries the result-derived cycle (D-923) of a committee elected in the even years: the Erie County
 * Board of Elections' canvass book of the 2024 Republican primary lists its county committee seats
 * with a two-year term.
 */
export const ERIE_COUNTY_COMMITTEE: FixtureOffice = {
  templateKey: 'county-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'ny_party_county_committee',
  trackSet: 'ny_party_county_committee',
  termYears: 2,
  staggerGroup: null,
  countyGeoid: '36029',
  partisan: true,
  payAnnualCents: null,
  population: null,
  derivedCycle: {
    first: 2024,
    every: 2,
    citation: {
      citation: 'Erie County Board of Elections, Primary 2024 Canvass Book (Republican)',
      sourceUrl:
        'https://elections.erie.gov/Files/Election%20Results/2024/Primary%202024%20Canvass%20Book%20(Republican).pdf',
      quote: 'County Committee Member Ellicott 1 2 Year Term Vote for Two',
      validFrom: '2024-06-25',
      validTo: null,
    },
  },
};
