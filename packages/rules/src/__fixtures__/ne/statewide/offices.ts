// The fixture offices of Nebraska's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function executive(templateKey: string, officeTypeId: string): Office {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'ne_state_executive',
    trackSet: 'ne_partisan',
    staggerGroup: 'A',
  };
}

/** The executive officers, elected in 1994 and each four years thereafter (32-506, 32-507). */
export const GOVERNOR = executive('governor', 'governor');
export const SECRETARY_OF_STATE = executive('secretary-of-state', 'secretary-of-state');
export const ATTORNEY_GENERAL = executive('attorney-general', 'attorney-general');
export const STATE_TREASURER = executive('state-treasurer', 'state-treasurer');
export const AUDITOR_OF_PUBLIC_ACCOUNTS = executive(
  'auditor-of-public-accounts',
  'statewide-executive-other',
);

function commissioner(district: number): Office {
  return {
    templateKey: `public-service-commissioner-district-${String(district)}`,
    officeTypeId: 'utility-commission',
    jurisdictionKind: 'state',
    schedule: 'ne_public_service_commission',
    trackSet: 'ne_partisan',
    staggerGroup: null,
  };
}

/** District one, elected in 1994 and each six years thereafter (32-509(2)). */
export const COMMISSIONER_DISTRICT_1 = commissioner(1);
/** District two, elected in 1996 and each six years thereafter (32-509(2)). */
export const COMMISSIONER_DISTRICT_2 = commissioner(2);

function member(group: 'A' | 'B'): Office {
  return {
    templateKey: 'state-senate',
    officeTypeId: 'state-senate',
    jurisdictionKind: 'state',
    schedule: 'ne_legislature',
    trackSet: 'ne_nonpartisan',
    staggerGroup: group,
  };
}

/** A member from an even-numbered district (group A: 1994 and each four years, 32-508). */
export const MEMBER_EVEN_DISTRICT = member('A');
/** A member from an odd-numbered district (group B: 1996 and each four years, 32-508). */
export const MEMBER_ODD_DISTRICT = member('B');
