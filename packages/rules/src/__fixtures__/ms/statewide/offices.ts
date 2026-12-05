// The fixture offices of Mississippi's statewide family: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function office(templateKey: string, officeTypeId: string, schedule: string): Office {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule,
    trackSet: 'ms_partisan',
    staggerGroup: 'A',
  };
}

/** The statewide officers, elected in 2023 and every four years thereafter (23-15-193(1)). */
export const GOVERNOR = office('governor', 'governor', 'ms_state');
export const LIEUTENANT_GOVERNOR = office(
  'lieutenant-governor',
  'statewide-executive-other',
  'ms_state',
);
export const SECRETARY_OF_STATE = office('secretary-of-state', 'secretary-of-state', 'ms_state');
export const ATTORNEY_GENERAL = office('attorney-general', 'attorney-general', 'ms_state');
export const STATE_TREASURER = office('state-treasurer', 'state-treasurer', 'ms_state');
export const COMMISSIONER_OF_INSURANCE = office(
  'commissioner-of-insurance',
  'insurance-commissioner',
  'ms_state',
);

/** A Public Service Commissioner, elected from a Supreme Court district. */
export const PSC_NORTHERN: Office = {
  ...office(
    'public-service-commissioner-northern-district',
    'utility-commission',
    'ms_state_district',
  ),
  staggerGroup: null,
};

/** A member of each house of the Legislature (group A: 2023 and every four years). */
export const STATE_SENATOR = office('state-senate', 'state-senate', 'ms_legislature');
export const STATE_REPRESENTATIVE = office('state-house', 'state-house', 'ms_legislature');

/** A Representative in Congress, nominated at the congressional primary (23-15-1031). */
export const US_REPRESENTATIVE: Office = {
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  jurisdictionKind: 'state',
  schedule: 'ms_federal',
  trackSet: 'ms_partisan',
  staggerGroup: null,
};
