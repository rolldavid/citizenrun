// The fixture offices of Iowa's statewide family: only the keys the part reads.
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
    trackSet: 'ia_partisan',
    staggerGroup,
  };
}

/** The state officers elected in 2022, 2026 and each four years (Iowa Code 39.9). */
export const GOVERNOR = office('governor', 'governor', 'ia_primary', 'A');
export const LIEUTENANT_GOVERNOR = office(
  'lieutenant-governor',
  'statewide-executive-other',
  'ia_lieutenant_governor',
  'A',
);
export const SECRETARY_OF_STATE = office(
  'secretary-of-state',
  'secretary-of-state',
  'ia_primary',
  'A',
);
export const AUDITOR_OF_STATE = office(
  'auditor-of-state',
  'statewide-executive-other',
  'ia_primary',
  'A',
);
export const TREASURER_OF_STATE = office(
  'treasurer-of-state',
  'state-treasurer',
  'ia_primary',
  'A',
);
export const SECRETARY_OF_AGRICULTURE = office(
  'secretary-of-agriculture',
  'statewide-executive-other',
  'ia_primary',
  'A',
);
export const ATTORNEY_GENERAL = office('attorney-general', 'attorney-general', 'ia_primary', 'A');
/** A senator of an odd-numbered district (group A: 2022, 2026, ...). */
export const SENATOR_ODD = office('state-senate', 'state-senate', 'ia_senate', 'A');
/** A senator of an even-numbered district (group B: 2024, 2028, ...). */
export const SENATOR_EVEN = office('state-senate', 'state-senate', 'ia_senate', 'B');
/** A state representative, elected every even year. */
export const REPRESENTATIVE = office('state-house', 'state-house', 'ia_primary', 'A');
/** A United States Senator and a Representative in Congress, nominated at the primary. */
export const US_SENATOR = office('us-senate', 'us-senate', 'ia_primary', null);
export const US_REPRESENTATIVE = office('us-house', 'us-house', 'ia_primary', null);

/** The state offices nominated at the 2022 and 2026 primaries, each filing with the Secretary of State. */
export const PRIMARY_OFFICES_STATE_YEAR: readonly FixtureOffice[] = [
  GOVERNOR,
  SECRETARY_OF_STATE,
  AUDITOR_OF_STATE,
  TREASURER_OF_STATE,
  SECRETARY_OF_AGRICULTURE,
  ATTORNEY_GENERAL,
  SENATOR_ODD,
  REPRESENTATIVE,
];
/** The state offices nominated at the 2024 primary. */
export const PRIMARY_OFFICES_2024: readonly FixtureOffice[] = [SENATOR_EVEN, REPRESENTATIVE];
/** The state offices a nonparty candidate files for in 2022 and 2026: the primary's and the Lieutenant Governor. */
export const GENERAL_OFFICES_STATE_YEAR: readonly FixtureOffice[] = [
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  SECRETARY_OF_STATE,
  AUDITOR_OF_STATE,
  TREASURER_OF_STATE,
  SECRETARY_OF_AGRICULTURE,
  ATTORNEY_GENERAL,
  SENATOR_ODD,
  REPRESENTATIVE,
];
/** The state offices a nonparty candidate files for in 2024. */
export const GENERAL_OFFICES_2024: readonly FixtureOffice[] = [SENATOR_EVEN, REPRESENTATIVE];

/** A case id's office part: the template key, with the Senate's district parity. */
export function officeLabel(of: FixtureOffice): string {
  if (of.officeTypeId !== 'state-senate') {
    return of.templateKey;
  }
  return of.staggerGroup === 'B' ? 'state-senate-even' : 'state-senate-odd';
}
