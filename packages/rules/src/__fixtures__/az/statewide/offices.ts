// The fixture offices of Arizona's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function executive(templateKey: string, officeTypeId: string): Office {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'az_state_executive',
    trackSet: 'az_partisan',
    staggerGroup: 'A',
  };
}

/** The executive officers, elected in 2022, 2026 and each fourth year (Ariz. Const. art. 5, sec. 1). */
export const GOVERNOR = executive('governor', 'governor');
export const LIEUTENANT_GOVERNOR = executive('lieutenant-governor', 'statewide-executive-other');
export const SECRETARY_OF_STATE = executive('secretary-of-state', 'secretary-of-state');
export const ATTORNEY_GENERAL = executive('attorney-general', 'attorney-general');
export const STATE_TREASURER = executive('state-treasurer', 'state-treasurer');
/** The State Mine Inspector, elected in the same years (Ariz. Const. art. 19). */
export const MINE_INSPECTOR = executive('state-mine-inspector', 'statewide-executive-other');

/** The Corporation Commission: one office, some of its five seats up every even year. */
export const CORPORATION_COMMISSIONER: Office = {
  templateKey: 'corporation-commission',
  officeTypeId: 'utility-commission',
  jurisdictionKind: 'state',
  schedule: 'az_corp_comm',
  trackSet: 'az_partisan',
  staggerGroup: null,
};

function member(officeTypeId: 'state-senate' | 'state-house'): Office {
  return {
    templateKey: officeTypeId,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'az_legislature',
    trackSet: 'az_partisan',
    staggerGroup: 'A',
  };
}

/** A senator and a representative, elected every even year (Ariz. Const. art. 4, pt. 2, sec. 21). */
export const SENATOR = member('state-senate');
export const REPRESENTATIVE = member('state-house');

/** The offices that file for a party primary or by nomination petition in an executive year. */
export const EXECUTIVE_YEAR_FILERS = [
  ['governor', GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['attorney-general', ATTORNEY_GENERAL],
  ['treasurer', STATE_TREASURER],
  ['mine-inspector', MINE_INSPECTOR],
  ['corporation-commission', CORPORATION_COMMISSIONER],
  ['house', REPRESENTATIVE],
  ['senate', SENATOR],
] as const;

/** The offices that file in a year with no executive election. */
export const OTHER_YEAR_FILERS = [
  ['corporation-commission', CORPORATION_COMMISSIONER],
  ['house', REPRESENTATIVE],
  ['senate', SENATOR],
] as const;
