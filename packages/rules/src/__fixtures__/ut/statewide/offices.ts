// The fixture offices of Utah's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function executive(templateKey: string, officeTypeId: string): Office {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'ut_state_executive',
    trackSet: 'ut_qpp',
    staggerGroup: 'A',
  };
}

/** The executive officers, elected in 2024 and each four years after (Utah Const. art. VII, sec. 1). */
export const GOVERNOR = executive('governor', 'governor');
export const LIEUTENANT_GOVERNOR = executive('lieutenant-governor', 'statewide-executive-other');
export const ATTORNEY_GENERAL = executive('attorney-general', 'attorney-general');
export const STATE_AUDITOR = executive('state-auditor', 'statewide-executive-other');
export const STATE_TREASURER = executive('state-treasurer', 'state-treasurer');

function senator(group: 'A' | 'B'): Office {
  return {
    templateKey: 'state-senate',
    officeTypeId: 'state-senate',
    jurisdictionKind: 'state',
    schedule: 'ut_legislature',
    trackSet: 'ut_qpp',
    staggerGroup: group,
  };
}

/** A senator of group A, elected in 2022 and each four years after (Utah Code 36-1-102(1)(a)). */
export const SENATOR_GROUP_A = senator('A');
/** A senator of group B, elected in 2024 and each four years after (Utah Code 36-1-102(1)(b)). */
export const SENATOR_GROUP_B = senator('B');

/** A representative, elected every even year (Utah Const. art. VI, sec. 3). */
export const REPRESENTATIVE: Office = {
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  jurisdictionKind: 'state',
  schedule: 'ut_legislature',
  trackSet: 'ut_qpp',
  staggerGroup: 'A',
};
