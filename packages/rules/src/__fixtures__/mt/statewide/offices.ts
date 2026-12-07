// The fixture offices of Montana's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function executive(templateKey: string, officeTypeId: string): Office {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'mt_executive',
    trackSet: 'mt_partisan',
    staggerGroup: 'A',
  };
}

/** The executive officers: four-year terms (Mont. Const. art. VI, § 1). */
export const GOVERNOR = executive('governor', 'governor');
export const SECRETARY_OF_STATE = executive('secretary-of-state', 'secretary-of-state');
export const ATTORNEY_GENERAL = executive('attorney-general', 'attorney-general');
export const STATE_AUDITOR = executive('state-auditor', 'statewide-executive-other');

/** A public service commissioner of one district (69-1-104). */
export function commissioner(district: 1 | 2 | 3 | 4 | 5): Office {
  return {
    templateKey: `public-service-commissioner-district-${String(district)}`,
    officeTypeId: 'utility-commission',
    jurisdictionKind: 'state',
    schedule: 'mt_psc',
    trackSet: 'mt_partisan',
    staggerGroup: null,
  };
}

/** A state senator of one of the two groups (art. V, § 3). */
export function senator(group: 'A' | 'B'): Office {
  return {
    templateKey: 'state-senate',
    officeTypeId: 'state-senate',
    jurisdictionKind: 'state',
    schedule: 'mt_legislature',
    trackSet: 'mt_partisan',
    staggerGroup: group,
  };
}

/** A state representative: two-year terms (art. V, § 3). */
export const STATE_REPRESENTATIVE: Office = {
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  jurisdictionKind: 'state',
  schedule: 'mt_legislature',
  trackSet: 'mt_partisan',
  staggerGroup: 'A',
};
