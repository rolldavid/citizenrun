// The fixture offices of Missouri's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

export type FixtureOffice = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function office(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  staggerGroup: string | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule,
    trackSet: 'mo_partisan',
    staggerGroup,
  };
}

/** The officers elected at the presidential elections (Mo. Const. art. IV, sec. 17). */
export const GOVERNOR = office('governor', 'governor', 'mo_primary', 'A');
export const LIEUTENANT_GOVERNOR = office(
  'lieutenant-governor',
  'statewide-executive-other',
  'mo_primary',
  'A',
);
export const SECRETARY_OF_STATE = office(
  'secretary-of-state',
  'secretary-of-state',
  'mo_primary',
  'A',
);
export const STATE_TREASURER = office('state-treasurer', 'state-treasurer', 'mo_primary', 'A');
export const ATTORNEY_GENERAL = office('attorney-general', 'attorney-general', 'mo_primary', 'A');
/** The State Auditor, elected in 2022, 2026 and each four years. */
export const STATE_AUDITOR = office('state-auditor', 'statewide-executive-other', 'mo_primary', 'A');
/** A senator of an even-numbered district (group A: 2022, 2026, ...). */
export const SENATOR_EVEN = office('state-senate', 'state-senate', 'mo_senate', 'A');
/** A senator of an odd-numbered district (group B: 2024, 2028, ...). */
export const SENATOR_ODD = office('state-senate', 'state-senate', 'mo_senate', 'B');
/** A state representative, elected every even year. */
export const REPRESENTATIVE = office('state-house', 'state-house', 'mo_primary', 'A');
/** A United States Senator and a Representative in Congress, nominated at the primary. */
export const US_SENATOR = office('us-senate', 'us-senate', 'mo_primary', null);
export const US_REPRESENTATIVE = office('us-house', 'us-house', 'mo_primary', null);

/** The state offices on the 2024 ballot, each filing with the Secretary of State. */
export const OFFICES_2024: readonly FixtureOffice[] = [
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  SECRETARY_OF_STATE,
  STATE_TREASURER,
  ATTORNEY_GENERAL,
  SENATOR_ODD,
  REPRESENTATIVE,
];
/** The state offices on the 2022 and 2026 ballots, each filing with the Secretary of State. */
export const OFFICES_MIDTERM: readonly FixtureOffice[] = [
  STATE_AUDITOR,
  SENATOR_EVEN,
  REPRESENTATIVE,
];

/** A case id's office part: the template key, with the Senate's district parity. */
export function officeLabel(office: FixtureOffice): string {
  if (office.officeTypeId !== 'state-senate') {
    return office.templateKey;
  }
  return office.staggerGroup === 'B' ? 'state-senate-odd' : 'state-senate-even';
}
