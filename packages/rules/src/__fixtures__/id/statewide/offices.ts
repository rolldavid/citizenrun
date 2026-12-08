// The fixture offices of Idaho's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function executive(templateKey: string, officeTypeId: string): Office {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'id_executive',
    trackSet: 'id_partisan',
    staggerGroup: 'A',
  };
}

/** The executive officers: four-year terms (Idaho Const. art. IV, § 1). */
export const GOVERNOR = executive('governor', 'governor');
export const LIEUTENANT_GOVERNOR = executive('lieutenant-governor', 'statewide-executive-other');
export const SECRETARY_OF_STATE = executive('secretary-of-state', 'secretary-of-state');
export const STATE_CONTROLLER = executive('state-controller', 'state-treasurer');
export const STATE_TREASURER = executive('state-treasurer', 'state-treasurer');
export const ATTORNEY_GENERAL = executive('attorney-general', 'attorney-general');

export const EXECUTIVES = [
  ['governor', GOVERNOR],
  ['lieutenant-governor', LIEUTENANT_GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['state-controller', STATE_CONTROLLER],
  ['state-treasurer', STATE_TREASURER],
  ['attorney-general', ATTORNEY_GENERAL],
] as const;

function legislator(officeTypeId: 'state-senate' | 'state-house'): Office {
  return {
    templateKey: officeTypeId,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'id_legislature',
    trackSet: 'id_partisan',
    staggerGroup: 'A',
  };
}

/** A state senator and a state representative: two-year terms (art. III, § 3). */
export const STATE_SENATOR = legislator('state-senate');
export const STATE_REPRESENTATIVE = legislator('state-house');

export const LEGISLATORS = [
  ['senate', STATE_SENATOR],
  ['house', STATE_REPRESENTATIVE],
] as const;
