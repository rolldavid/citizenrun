// The statewide, district and federal offices the statewide family's fixtures run the rules on,
// with every OfficeRef key the part reads. The Secretary of the State's calendars give state offices
// and the office of Representative in Congress one day on which petitions are issued and the
// General Assembly's districts a later one.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function office(
  officeTypeId: string,
  templateKey: string,
  schedule: string,
  termYears: number,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule,
    trackSet: 'ct_state_partisan',
    termYears,
    staggerGroup: null,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const GOVERNOR = office('governor', 'governor', 'ct_statewide', 4);
export const LIEUTENANT_GOVERNOR = office(
  'statewide-executive-other',
  'lieutenant-governor',
  'ct_statewide',
  4,
);
export const SECRETARY = office('secretary-of-state', 'secretary-of-the-state', 'ct_statewide', 4);
export const TREASURER = office('state-treasurer', 'treasurer', 'ct_statewide', 4);
export const COMPTROLLER = office('state-treasurer', 'comptroller', 'ct_statewide', 4);
export const ATTORNEY_GENERAL = office('attorney-general', 'attorney-general', 'ct_statewide', 4);
export const US_SENATE = office('us-senate', 'us-senate', 'ct_state', 6);
export const US_HOUSE = office('us-house', 'us-house', 'ct_state', 2);
export const STATE_SENATE = office('state-senate', 'state-senate', 'ct_legislature', 2);
export const STATE_HOUSE = office('state-house', 'state-house', 'ct_legislature', 2);

/** The six officers elected every four years (Conn. Gen. Stat. § 9-181). */
export const OFFICERS: readonly FixtureOffice[] = [
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  SECRETARY,
  TREASURER,
  COMPTROLLER,
  ATTORNEY_GENERAL,
];

/** The General Assembly's districts. */
export const ASSEMBLY: readonly FixtureOffice[] = [STATE_SENATE, STATE_HOUSE];

/** A fixture case id part for an office: its template key. */
export const caseKey = (o: FixtureOffice): string => o.templateKey;
