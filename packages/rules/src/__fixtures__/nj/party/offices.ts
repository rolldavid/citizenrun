// The New Jersey party offices the fixtures run the rules on, with every OfficeRef key they read.
import type { DerivedCycle, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

const SUSSEX_CLERK_URL = 'https://www.sussexcountyclerk.org/217/Party-County-Committee';
const SUSSEX_CYCLE_QUOTE =
  "Sussex County's Democratic and Republican county committee members are elected every four years. Both parties hold their elections in odd-numbered years, but not in the same year. The Republican County Committee will hold elections in 2025, whereas the Democratic County Committee will hold its next elections in 2027.";

function committee(
  countyGeoid: string,
  derivedCycle: DerivedCycle | null,
  termYears: number | null,
): FixtureOffice {
  return {
    templateKey: 'county-committee-member',
    officeTypeId: 'party-precinct-committee',
    jurisdictionKind: 'party',
    schedule: 'nj_party_county_committee',
    trackSet: 'nj_party_county_committee',
    termYears,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
    derivedCycle,
  };
}

/**
 * A Democratic county committee seat in Sussex County, filed with the municipal clerk. Its cycle
 * (D-923) is the one the Sussex County Clerk states: every four years, next in 2027.
 */
export const SUSSEX_DEMOCRATIC_COMMITTEE: FixtureOffice = committee(
  '34037',
  {
    first: 2027,
    every: 4,
    citation: {
      citation: 'Sussex County Clerk, Party County Committee',
      sourceUrl: SUSSEX_CLERK_URL,
      quote: SUSSEX_CYCLE_QUOTE,
      validFrom: '2023-01-01',
      validTo: null,
    },
  },
  4,
);

/** A Republican county committee seat in Sussex County: every four years, from 2025. */
export const SUSSEX_REPUBLICAN_COMMITTEE: FixtureOffice = committee(
  '34037',
  {
    first: 2025,
    every: 4,
    citation: {
      citation: 'Sussex County Clerk, Party County Committee',
      sourceUrl: SUSSEX_CLERK_URL,
      quote: SUSSEX_CYCLE_QUOTE,
      validFrom: '2023-01-01',
      validTo: null,
    },
  },
  4,
);

/**
 * A Democratic county committee seat in Salem County. The by-laws the Salem County Board of
 * Elections posts (N.J.S.A. 19:5-3.2) elect it every four years at the primary of presidential
 * election years.
 */
export const SALEM_DEMOCRATIC_COMMITTEE: FixtureOffice = committee(
  '34033',
  {
    first: 2024,
    every: 4,
    citation: {
      citation: 'Salem County Democratic Committee by-laws, art. I, sec. 1',
      sourceUrl: 'https://elections.salemcountynj.gov/democratic-by-laws/',
      quote:
        'Section 1. ELECTED MEMBERSHIP: The County Committee shall be composed of two members elected every 4 years, at the Primary Election held on Presidential Election years by the Democratic voters of each election district of the County.',
      validFrom: '2024-03-23',
      validTo: null,
    },
  },
  4,
);

/**
 * A Democratic county committee seat in Burlington County. Its by-laws elect it every four years at
 * the primary of even-numbered years without naming the years, so it has no cycle and no contest
 * (D-923); its petition still files by the primary's deadline.
 */
export const BURLINGTON_DEMOCRATIC_COMMITTEE: FixtureOffice = committee('34005', null, 4);
