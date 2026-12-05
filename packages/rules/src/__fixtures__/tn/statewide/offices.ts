// The fixture offices of Tennessee's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

const PARTISAN = {
  jurisdictionKind: 'state',
  schedule: 'tn_state_federal',
  trackSet: 'tn_partisan',
  partisan: true,
} as const;

/** The Governor: four-year terms, elected in 2022 and 2026 (Tenn. Const. art. III, § 4). */
export const GOVERNOR: Office = {
  ...PARTISAN,
  templateKey: 'governor',
  officeTypeId: 'governor',
  staggerGroup: 'A',
  termYears: 4,
};

/** A state senator of an odd-numbered district (the fragment's group A, first elected 2022). */
export const SENATOR_ODD: Office = {
  ...PARTISAN,
  templateKey: 'state-senate',
  officeTypeId: 'state-senate',
  schedule: 'tn_senate',
  staggerGroup: 'A',
  termYears: 4,
};

/** A state senator of an even-numbered district (the fragment's group B, first elected 2024). */
export const SENATOR_EVEN: Office = { ...SENATOR_ODD, staggerGroup: 'B' };

/** A state representative: two-year terms, every district every even year. */
export const REPRESENTATIVE: Office = {
  ...PARTISAN,
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  staggerGroup: 'A',
  termYears: 2,
};

/** A U.S. Representative from Tennessee. */
export const US_REPRESENTATIVE: Office = {
  ...PARTISAN,
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  staggerGroup: null,
  termYears: 2,
};

/** A U.S. Senator from Tennessee; its class gives its years (stage 2). */
export const US_SENATOR: Office = {
  ...PARTISAN,
  templateKey: 'us-senate',
  officeTypeId: 'us-senate',
  staggerGroup: 'A',
  termYears: 6,
};
