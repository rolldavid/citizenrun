// The fixture offices of South Dakota's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

/** The Governor: nominated at the primary, elected in nonpresidential years (art. IV, § 2). */
export const GOVERNOR: Office = {
  templateKey: 'governor',
  officeTypeId: 'governor',
  jurisdictionKind: 'state',
  schedule: 'sd_gubernatorial',
  trackSet: 'sd_partisan',
  staggerGroup: 'A',
};

function member(officeTypeId: 'state-senate' | 'state-house'): Office {
  return {
    templateKey: officeTypeId,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule: 'sd_primary_general',
    trackSet: 'sd_partisan',
    staggerGroup: 'A',
  };
}

/** A state senator and a state representative: two-year terms (art. III, § 6). */
export const STATE_SENATOR = member('state-senate');
export const STATE_REPRESENTATIVE = member('state-house');

/** The attorney general: nominated by the party's state convention (12-5-21). */
export const ATTORNEY_GENERAL: Office = {
  templateKey: 'attorney-general',
  officeTypeId: 'attorney-general',
  jurisdictionKind: 'state',
  schedule: 'sd_convention',
  trackSet: 'sd_convention',
  staggerGroup: 'A',
};

/** A public utilities commissioner: one elected at each general election (49-1-2). */
export const PUBLIC_UTILITIES_COMMISSIONER: Office = {
  templateKey: 'public-utilities-commissioner',
  officeTypeId: 'utility-commission',
  jurisdictionKind: 'state',
  schedule: 'sd_convention',
  trackSet: 'sd_convention',
  staggerGroup: null,
};
