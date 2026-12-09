// The fixture offices of Nevada's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function executive(templateKey: string, officeTypeId: string): Office {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'nv_executive',
    trackSet: 'nv_partisan',
    staggerGroup: 'A',
  };
}

/** The executive officers: four-year terms, chosen in 1866 and every fourth year (NRS 223.020). */
export const GOVERNOR = executive('governor', 'governor');
export const LIEUTENANT_GOVERNOR = executive('lieutenant-governor', 'statewide-executive-other');
export const SECRETARY_OF_STATE = executive('secretary-of-state', 'secretary-of-state');
export const STATE_TREASURER = executive('state-treasurer', 'state-treasurer');
export const STATE_CONTROLLER = executive('state-controller', 'state-treasurer');
export const ATTORNEY_GENERAL = executive('attorney-general', 'attorney-general');

export const EXECUTIVES = [
  ['governor', GOVERNOR],
  ['lieutenant-governor', LIEUTENANT_GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['state-treasurer', STATE_TREASURER],
  ['state-controller', STATE_CONTROLLER],
  ['attorney-general', ATTORNEY_GENERAL],
] as const;

function legislator(officeTypeId: 'state-senate' | 'state-house', staggerGroup: string): Office {
  return {
    templateKey: officeTypeId,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'nv_legislature',
    trackSet: 'nv_partisan',
    staggerGroup,
  };
}

/** A senator of each half (group A elected in 2022 and 2026, group B in 2024) and an Assembly member. */
export const SENATOR_A = legislator('state-senate', 'A');
export const SENATOR_B = legislator('state-senate', 'B');
export const ASSEMBLY_MEMBER = legislator('state-house', 'A');

/** The legislators elected in an even year: the Assembly and the Senate half of that year. */
export function legislatorsOf(year: number) {
  return [
    ['senate', year % 4 === 0 ? SENATOR_B : SENATOR_A],
    ['assembly', ASSEMBLY_MEMBER],
  ] as const;
}
