// The statewide, district and federal offices the statewide family's fixtures run the rules on, with
// every OfficeRef key the part reads. The Secretary of the Commonwealth's calendars group them in
// two: district offices (the Governor's Council and both chambers), filed by the last Tuesday in
// May, and federal and statewide offices, filed later.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function stateOffice(officeTypeId: string, templateKey: string, termYears: number): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'ma_state_election',
    trackSet: 'ma_partisan',
    termYears,
    staggerGroup: null,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const STATE_HOUSE = stateOffice('state-house', 'state-house', 2);
export const STATE_SENATE = stateOffice('state-senate', 'state-senate', 2);
export const GOVERNORS_COUNCIL = stateOffice(
  'statewide-executive-other',
  'governors-council',
  2,
);

export const GOVERNOR = stateOffice('governor', 'governor', 4);
export const LIEUTENANT_GOVERNOR = stateOffice(
  'statewide-executive-other',
  'lieutenant-governor',
  4,
);
export const ATTORNEY_GENERAL = stateOffice('attorney-general', 'attorney-general', 4);
export const SECRETARY = stateOffice('secretary-of-state', 'secretary-of-the-commonwealth', 4);
export const TREASURER = stateOffice('state-treasurer', 'treasurer-and-receiver-general', 4);
export const AUDITOR = stateOffice('statewide-executive-other', 'state-auditor', 4);
export const US_SENATE = stateOffice('us-senate', 'us-senate', 6);
export const US_HOUSE = stateOffice('us-house', 'us-house', 2);

/** The district offices: the Governor's Council and both chambers. */
export const DISTRICT_OFFICES: readonly FixtureOffice[] = [
  STATE_SENATE,
  STATE_HOUSE,
  GOVERNORS_COUNCIL,
];

/** The federal offices. */
export const FEDERAL_OFFICES: readonly FixtureOffice[] = [US_SENATE, US_HOUSE];

/** The federal and statewide offices of a year the Governor and the other officers are elected. */
export const FEDERAL_AND_STATEWIDE_OFFICES: readonly FixtureOffice[] = [
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  ATTORNEY_GENERAL,
  SECRETARY,
  TREASURER,
  AUDITOR,
  ...FEDERAL_OFFICES,
];

/** A fixture case id part for an office: its template key. */
export const caseKey = (office: FixtureOffice): string => office.templateKey;
