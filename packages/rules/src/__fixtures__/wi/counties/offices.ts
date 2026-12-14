// The county offices the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads. Populations are the 2026 Census listing's.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

const RUSK = { countyGeoid: '55107', population: 14168 } as const;
const ONEIDA = { countyGeoid: '55085', population: 38175 } as const;

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  trackSet: string,
  partisan: boolean,
  termYears: number,
  county: { readonly countyGeoid: string; readonly population: number },
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet,
    termYears,
    staggerGroup: null,
    countyGeoid: county.countyGeoid,
    partisan,
    payAnnualCents: null,
    population: county.population,
  };
}

function board(county: typeof RUSK | typeof ONEIDA): FixtureOffice {
  return countyOffice(
    'board-of-supervisors',
    'county-commission',
    'wi_county_board',
    'wi_county_spring',
    false,
    2,
    county,
  );
}

function officer(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  county: typeof RUSK | typeof ONEIDA,
): FixtureOffice {
  return countyOffice(templateKey, officeTypeId, schedule, 'wi_county_partisan', true, 4, county);
}

/** The county boards of supervisors, elected at the spring election of even-numbered years. */
export const BOARD_RUSK = board(RUSK);
export const BOARD_ONEIDA = board(ONEIDA);

/** Elected from 2006, every four years (59.20(2)(b), (bm)). */
export const SHERIFF_RUSK = officer('sheriff', 'sheriff', 'wi_county_officer_2006', RUSK);
export const SHERIFF_ONEIDA = officer('sheriff', 'sheriff', 'wi_county_officer_2006', ONEIDA);
export const CLERK_OF_COURT_ONEIDA = officer(
  'clerk-of-circuit-court',
  'county-row-other',
  'wi_county_officer_2006',
  ONEIDA,
);

/** Elected from 2008, every four years (59.20(2)(a)). */
export const CLERK_ONEIDA = officer('county-clerk', 'county-clerk', 'wi_county_officer_2008', ONEIDA);
export const TREASURER_ONEIDA = officer(
  'county-treasurer',
  'county-treasurer',
  'wi_county_officer_2008',
  ONEIDA,
);
export const REGISTER_ONEIDA = officer(
  'register-of-deeds',
  'county-row-other',
  'wi_county_officer_2008',
  ONEIDA,
);

/** Elected from 2008, every four years (978.01(1)). */
export const DA_ONEIDA = officer('district-attorney', 'district-attorney', 'wi_county_da', ONEIDA);
