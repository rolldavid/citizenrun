// The fixture offices of Indiana's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function office(
  templateKey: string,
  officeTypeId: string,
  convention: boolean,
  staggerGroup: string | null,
): Office {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: convention ? 'in_convention' : 'in_primary',
    trackSet: convention ? 'in_convention_office' : 'in_partisan',
    staggerGroup,
  };
}

/** The Governor, nominated at the primary, elected in 2024 and each four years. */
export const GOVERNOR = office('governor', 'governor', false, 'A');
/** A senator of the districts elected in 2022 and each four years (group A). */
export const SENATOR_2022_DISTRICT = office('state-senate', 'state-senate', false, 'A');
/** A senator of the districts elected in 2024 and each four years (group B). */
export const SENATOR_2024_DISTRICT = office('state-senate', 'state-senate', false, 'B');
/** A state representative, elected every even year. */
export const REPRESENTATIVE = office('state-house', 'state-house', false, 'A');
/** A United States Senator, nominated at the primary. */
export const US_SENATOR = office('us-senate', 'us-senate', false, null);

/** The officers a party's state convention nominates (IC 3-8-4-2). */
export const LIEUTENANT_GOVERNOR = office(
  'lieutenant-governor',
  'statewide-executive-other',
  true,
  'A',
);
export const ATTORNEY_GENERAL = office('attorney-general', 'attorney-general', true, 'A');
export const SECRETARY_OF_STATE = office('secretary-of-state', 'secretary-of-state', true, 'A');
export const STATE_COMPTROLLER = office(
  'state-comptroller',
  'statewide-executive-other',
  true,
  'A',
);
export const TREASURER_OF_STATE = office('treasurer-of-state', 'state-treasurer', true, 'A');
