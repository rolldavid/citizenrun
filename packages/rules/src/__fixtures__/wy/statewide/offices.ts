// The fixture offices of Wyoming's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

export type FixtureOffice = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function officer(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'wy_statewide',
    trackSet: 'wy_partisan',
    staggerGroup: 'A',
  };
}

/** The four officers elected with the Governor (Wyo. Const. art. 4, §§ 1 and 11). */
export const GOVERNOR = officer('governor', 'governor');
export const SECRETARY_OF_STATE = officer('secretary-of-state', 'secretary-of-state');
export const STATE_AUDITOR = officer('state-auditor', 'statewide-executive-other');
export const STATE_TREASURER = officer('state-treasurer', 'state-treasurer');

/** A state senator of the odd (A) or even (B) group (W.S. 28-2-117(b)). */
export function senator(group: 'A' | 'B'): FixtureOffice {
  return {
    templateKey: 'state-senate',
    officeTypeId: 'state-senate',
    jurisdictionKind: 'state',
    schedule: 'wy_senate',
    trackSet: 'wy_partisan',
    staggerGroup: group,
  };
}

/** A state representative: two-year terms (Wyo. Const. art. 3, § 2). */
export const STATE_REPRESENTATIVE: FixtureOffice = {
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  jurisdictionKind: 'state',
  schedule: 'wy_house',
  trackSet: 'wy_partisan',
  staggerGroup: 'A',
};

/** The officers elected in the gubernatorial years, with their case names. */
export const OFFICERS = [
  ['governor', GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['state-auditor', STATE_AUDITOR],
  ['state-treasurer', STATE_TREASURER],
] as const;
