// The county offices the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads. Each carries the cycle its county board's published list gives it.
import type { DerivedCycle, RulesFixture } from '../../../types.ts';
import { TOMPKINS_2026, TOMPKINS_OFFICES_2026 } from './calendars.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

const ERIE_OFFICES_2024 =
  'https://elections.erie.gov/pdfs/2024%20Offices%20to%20be%20Elected%203-18-24.pdf';

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
  derivedCycle: DerivedCycle,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'ny_county_constitutional',
    trackSet: 'ny_county_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
    derivedCycle,
  };
}

/** Erie County's district attorney (36029), on the Erie board's list of offices to be elected in 2024. */
export const ERIE_DISTRICT_ATTORNEY = countyOffice('district-attorney', 'district-attorney', '36029', {
  first: 2024,
  every: 4,
  citation: {
    citation: 'Erie County Board of Elections, 2024 Offices to be Elected',
    sourceUrl: ERIE_OFFICES_2024,
    quote: 'Erie County Family Court Judge 10 year VACANT District Attorney 4 year',
    validFrom: '2024-03-18',
    validTo: null,
  },
});

/** Tompkins County's sheriff (36109), on the Tompkins board's list of offices to be filled in 2026. */
export const TOMPKINS_SHERIFF = countyOffice('sheriff', 'sheriff', '36109', {
  first: 2026,
  every: 4,
  citation: {
    citation: TOMPKINS_2026.title,
    sourceUrl: TOMPKINS_2026.url,
    quote: TOMPKINS_OFFICES_2026,
    validFrom: '2026-01-01',
    validTo: null,
  },
});

/** One office of each county office type the fixtures file on. */
export const NY_COUNTY_OFFICES: readonly FixtureOffice[] = [ERIE_DISTRICT_ATTORNEY, TOMPKINS_SHERIFF];
