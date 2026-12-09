// The fixture offices of New Mexico's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function executive(templateKey: string, officeTypeId: string): Office {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'nm_state_executive',
    trackSet: 'nm_partisan',
    staggerGroup: 'A',
  };
}

/** The executive officers, elected in 2026 and each four years after (N.M. Const. art. V, sec. 1). */
export const GOVERNOR = executive('governor', 'governor');
export const LIEUTENANT_GOVERNOR = executive('lieutenant-governor', 'statewide-executive-other');
export const SECRETARY_OF_STATE = executive('secretary-of-state', 'secretary-of-state');
export const ATTORNEY_GENERAL = executive('attorney-general', 'attorney-general');
export const STATE_AUDITOR = executive('state-auditor', 'statewide-executive-other');
export const STATE_TREASURER = executive('state-treasurer', 'state-treasurer');
export const LAND_COMMISSIONER = executive(
  'commissioner-of-public-lands',
  'oil-gas-land-commission',
);

/** A senator, elected in 2024 and each four years after. */
export const SENATOR: Office = {
  templateKey: 'state-senate',
  officeTypeId: 'state-senate',
  jurisdictionKind: 'state',
  schedule: 'nm_legislature',
  trackSet: 'nm_partisan',
  staggerGroup: 'A',
};

/** A representative, elected every even year (N.M. Const. art. IV, sec. 4). */
export const REPRESENTATIVE: Office = {
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  jurisdictionKind: 'state',
  schedule: 'nm_legislature',
  trackSet: 'nm_partisan',
  staggerGroup: 'A',
};

/** A United States Representative and a United States Senator (the template's `federal` block). */
export const US_REPRESENTATIVE: Office = {
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  jurisdictionKind: 'state',
  schedule: 'nm_federal',
  trackSet: 'nm_partisan',
};
export const US_SENATOR: Office = {
  templateKey: 'us-senate',
  officeTypeId: 'us-senate',
  jurisdictionKind: 'state',
  schedule: 'nm_federal',
  trackSet: 'nm_partisan',
};
