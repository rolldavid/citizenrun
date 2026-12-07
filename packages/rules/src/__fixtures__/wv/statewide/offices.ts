// The fixture offices of West Virginia's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

const STATE_OFFICER = {
  jurisdictionKind: 'state',
  schedule: 'wv_state_officers',
  trackSet: 'wv_partisan',
  partisan: true,
  staggerGroup: 'A',
  termYears: 4,
} as const;

/** The Governor: four-year terms, elected in 1968 and every fourth year (W. Va. Code § 3-1-16). */
export const GOVERNOR: Office = { ...STATE_OFFICER, templateKey: 'governor', officeTypeId: 'governor' };
export const SECRETARY_OF_STATE: Office = {
  ...STATE_OFFICER,
  templateKey: 'secretary-of-state',
  officeTypeId: 'secretary-of-state',
};
export const ATTORNEY_GENERAL: Office = {
  ...STATE_OFFICER,
  templateKey: 'attorney-general',
  officeTypeId: 'attorney-general',
};
export const TREASURER: Office = {
  ...STATE_OFFICER,
  templateKey: 'state-treasurer',
  officeTypeId: 'state-treasurer',
};
export const AUDITOR: Office = {
  ...STATE_OFFICER,
  templateKey: 'state-auditor',
  officeTypeId: 'statewide-executive-other',
};
export const AGRICULTURE: Office = {
  ...STATE_OFFICER,
  templateKey: 'commissioner-of-agriculture',
  officeTypeId: 'statewide-executive-other',
};

/** A state senator: one of each district's two seats is elected at every even-year general. */
export const SENATOR: Office = {
  jurisdictionKind: 'state',
  templateKey: 'state-senate',
  officeTypeId: 'state-senate',
  schedule: 'wv_senate',
  trackSet: 'wv_partisan',
  partisan: true,
  staggerGroup: 'A',
  termYears: 4,
};

/** A member of the House of Delegates: two-year terms, every district every even year. */
export const DELEGATE: Office = {
  jurisdictionKind: 'state',
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  schedule: 'wv_general',
  trackSet: 'wv_partisan',
  partisan: true,
  staggerGroup: 'A',
  termYears: 2,
};

/** A U.S. Representative from West Virginia. */
export const US_REPRESENTATIVE: Office = {
  jurisdictionKind: 'state',
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  schedule: 'wv_general',
  trackSet: 'wv_partisan',
  partisan: true,
  staggerGroup: null,
  termYears: 2,
};

/** A U.S. Senator from West Virginia; its class gives its years (stage 2). */
export const US_SENATOR: Office = {
  jurisdictionKind: 'state',
  templateKey: 'us-senate',
  officeTypeId: 'us-senate',
  schedule: 'wv_general',
  trackSet: 'wv_partisan',
  partisan: true,
  staggerGroup: 'A',
  termYears: 6,
};
