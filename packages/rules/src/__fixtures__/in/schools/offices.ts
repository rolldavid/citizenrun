// The Indiana school board office the family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/**
 * A school board member whose seats are on every general election: a fixture office carrying the
 * result-derived cycle (D-942) of a board elected in 2024 and 2026, as the Election Division's
 * guides describe a board with seats up at each general election.
 */
export const SCHOOL_BOARD: FixtureOffice = {
  templateKey: 'school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'in_school_general',
  trackSet: 'in_school_petition',
  termYears: null,
  staggerGroup: null,
  countyGeoid: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
  derivedCycle: {
    first: 2024,
    every: 2,
    citation: {
      citation: 'IC 20-23-4-28',
      sourceUrl: 'https://www.in.gov/sos/elections/files/2024-Candidate-Guide.FINAL.pdf',
      quote:
        'All school corporations that elect school board members elect those members at the same time as the general election (November 5, 2024, or in certain cases, in November 2026).',
      validFrom: '2023-07-01',
      validTo: null,
    },
  },
};

/** The same office in a county the Central zone keeps (Lake County), for the local-date case. */
export const SCHOOL_BOARD_CENTRAL: FixtureOffice = { ...SCHOOL_BOARD, countyGeoid: '18089' };
