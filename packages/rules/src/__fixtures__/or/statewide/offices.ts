// The fixture offices of Oregon's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function executive(templateKey: string, officeTypeId: string, schedule: string): Office {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule,
    trackSet: 'or_partisan',
    staggerGroup: 'A',
  };
}

/** The Governor: elected in 2022 and every four years (Or. Const. art. V, § 1). */
export const GOVERNOR = executive('governor', 'governor', 'or_governor');
/** The Secretary of State, the State Treasurer and the Attorney General: 2024 and every four years. */
export const SECRETARY_OF_STATE = executive('secretary-of-state', 'secretary-of-state', 'or_executive');
export const STATE_TREASURER = executive('state-treasurer', 'state-treasurer', 'or_executive');
export const ATTORNEY_GENERAL = executive('attorney-general', 'attorney-general', 'or_executive');

/** The Commissioner of the Bureau of Labor and Industries, a nonpartisan office (ORS 249.002 (7)). */
export const LABOR_COMMISSIONER: Office = {
  templateKey: 'labor-commissioner',
  officeTypeId: 'labor-commissioner',
  jurisdictionKind: 'state',
  partisan: false,
  schedule: 'or_labor_commissioner',
  trackSet: 'or_nonpartisan',
  staggerGroup: 'A',
};

function legislator(officeTypeId: 'state-senate' | 'state-house'): Office {
  return {
    templateKey: officeTypeId,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'or_legislature',
    trackSet: 'or_partisan',
    staggerGroup: 'A',
  };
}

/** A state senator (four years) and a state representative (two years): Or. Const. art. IV, § 4. */
export const STATE_SENATOR = legislator('state-senate');
export const STATE_REPRESENTATIVE = legislator('state-house');

export const LEGISLATORS = [
  ['senate', STATE_SENATOR],
  ['house', STATE_REPRESENTATIVE],
] as const;

/** The executive offices elected with the Governor, and with the other executives. */
export const GOVERNOR_YEAR = [['governor', GOVERNOR]] as const;
export const EXECUTIVE_YEAR = [
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['state-treasurer', STATE_TREASURER],
  ['attorney-general', ATTORNEY_GENERAL],
] as const;
