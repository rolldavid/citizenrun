// The fixture offices of Colorado's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function executive(templateKey: string, officeTypeId: string): Office {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'co_state_executive',
    trackSet: 'co_major_party',
    staggerGroup: 'A',
  };
}

/** The executive officers, chosen in 2026 and each four years after (Colo. Const. art. IV, sec. 1). */
export const GOVERNOR = executive('governor', 'governor');
export const LIEUTENANT_GOVERNOR = executive('lieutenant-governor', 'statewide-executive-other');
export const SECRETARY_OF_STATE = executive('secretary-of-state', 'secretary-of-state');
export const ATTORNEY_GENERAL = executive('attorney-general', 'attorney-general');
export const STATE_TREASURER = executive('state-treasurer', 'state-treasurer');

function senator(group: 'A' | 'B'): Office {
  return {
    templateKey: 'state-senate',
    officeTypeId: 'state-senate',
    jurisdictionKind: 'state',
    schedule: 'co_legislature',
    trackSet: 'co_major_party',
    staggerGroup: group,
  };
}

/** A senator of group A, elected in 2026 and each four years after. */
export const SENATOR_GROUP_A = senator('A');
/** A senator of group B, elected in 2024 and each four years after. */
export const SENATOR_GROUP_B = senator('B');

/** A representative, elected every even year (Colo. Const. art. V, sec. 3(1)). */
export const REPRESENTATIVE: Office = {
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  jurisdictionKind: 'state',
  schedule: 'co_legislature',
  trackSet: 'co_major_party',
  staggerGroup: 'A',
};
