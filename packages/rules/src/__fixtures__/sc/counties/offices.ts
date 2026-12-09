// The county offices and the circuit solicitor on sc_county_partisan the counties family's fixtures
// run the rules on, with every OfficeRef key the part reads. The calendars are statewide; the
// county offices are Greenville County's (45045), the supervisor Berkeley County's (45015) and the
// solicitor the thirteenth circuit's.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

const GREENVILLE = '45045';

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
    schedule: 'sc_county_partisan',
    trackSet: 'sc_county_partisan',
    termYears,
    staggerGroup,
    countyGeoid: GREENVILLE,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Elected at each presidential general election (S.C. Code 23-11-10). */
export const SHERIFF = countyOffice('sheriff', 'sheriff', 'A', 4);
/** Elected at each alternate general election from 1948 (S.C. Code 17-5-10). */
export const CORONER = countyOffice('coroner', 'county-row-other', 'A', 4);
/** Greenville County's council, by single-member district. */
export const COUNCIL = countyOffice('greenville-county-council', 'county-commission', null, 4);
/** Berkeley County's supervisor, elected from 1982 every four years. */
export const SUPERVISOR: FixtureOffice = {
  ...countyOffice('berkeley-county-supervisor', 'county-executive', 'A', 4),
  countyGeoid: '45015',
};
export const TREASURER = countyOffice('treasurer', 'county-treasurer', null, 4);
/** The auditor, whose election year no text read gives (sc_county_local). */
export const AUDITOR: FixtureOffice = {
  ...countyOffice('auditor', 'county-clerk', null, null),
  schedule: 'sc_county_local',
};

/** The thirteenth circuit's solicitor: a statewide entry on the circuit's county union. */
export const SOLICITOR_13: FixtureOffice = {
  templateKey: 'solicitor-circuit-13',
  officeTypeId: 'district-attorney',
  jurisdictionKind: 'state',
  schedule: 'sc_county_partisan',
  trackSet: 'sc_county_partisan',
  termYears: 4,
  staggerGroup: 'A',
  countyGeoid: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** One office of each office type of the fragment. */
export const FRAGMENT_OFFICES: readonly FixtureOffice[] = [
  COUNCIL,
  SUPERVISOR,
  SHERIFF,
  SOLICITOR_13,
  AUDITOR,
  TREASURER,
  CORONER,
];
