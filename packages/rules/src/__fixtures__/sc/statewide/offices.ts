// The fixture offices of South Carolina's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

const OFFICER = {
  jurisdictionKind: 'state',
  schedule: 'sc_state_officers',
  trackSet: 'sc_partisan',
  partisan: true,
  staggerGroup: 'A',
  termYears: 4,
} as const;

/** The Governor: four-year terms, elected in 2018, 2022 and 2026 (S.C. Const. art. IV, §§ 3, 4). */
export const GOVERNOR: Office = { ...OFFICER, templateKey: 'governor', officeTypeId: 'governor' };

/** The Lieutenant Governor, elected jointly with the Governor (S.C. Const. art. IV, § 8). */
export const LIEUTENANT_GOVERNOR: Office = {
  ...OFFICER,
  templateKey: 'lieutenant-governor',
  officeTypeId: 'statewide-executive-other',
  schedule: 'sc_lieutenant_governor',
  trackSet: 'sc_running_mate',
};

/** The officers of S.C. Const. art. VI, § 7, coterminous with the Governor. */
export const SECRETARY_OF_STATE: Office = {
  ...OFFICER,
  templateKey: 'secretary-of-state',
  officeTypeId: 'secretary-of-state',
};
export const ATTORNEY_GENERAL: Office = {
  ...OFFICER,
  templateKey: 'attorney-general',
  officeTypeId: 'attorney-general',
};
export const TREASURER: Office = {
  ...OFFICER,
  templateKey: 'state-treasurer',
  officeTypeId: 'state-treasurer',
};
export const COMPTROLLER_GENERAL: Office = {
  ...OFFICER,
  templateKey: 'comptroller-general',
  officeTypeId: 'state-treasurer',
};
export const COMMISSIONER_OF_AGRICULTURE: Office = {
  ...OFFICER,
  templateKey: 'commissioner-of-agriculture',
  officeTypeId: 'statewide-executive-other',
};

/** A state senator: four-year terms, every seat elected in 2020, 2024 and 2028. */
export const SENATOR: Office = {
  jurisdictionKind: 'state',
  templateKey: 'state-senate',
  officeTypeId: 'state-senate',
  schedule: 'sc_senate',
  trackSet: 'sc_partisan',
  partisan: true,
  staggerGroup: 'A',
  termYears: 4,
};

/** A state representative: two-year terms, every district every even year. */
export const REPRESENTATIVE: Office = {
  ...SENATOR,
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  schedule: 'sc_state_federal',
  termYears: 2,
};

/** A U.S. Representative from South Carolina. */
export const US_REPRESENTATIVE: Office = {
  ...REPRESENTATIVE,
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  staggerGroup: null,
};

/** A U.S. Senator from South Carolina; its class gives its years (stage 2). */
export const US_SENATOR: Office = {
  ...REPRESENTATIVE,
  templateKey: 'us-senate',
  officeTypeId: 'us-senate',
  termYears: 6,
};
