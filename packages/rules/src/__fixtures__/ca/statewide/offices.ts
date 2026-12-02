// The fixture offices of the statewide family's California fixtures: only the keys the part reads.
import type { OfficeRef } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

/** A district member of the State Board of Equalization: four-year terms (Cal. Const. art. XIII, § 17). */
export const BOARD_OF_EQUALIZATION: Office = {
  templateKey: 'board-of-equalization',
  officeTypeId: 'statewide-executive-other',
  jurisdictionKind: 'state',
  schedule: 'ca_equalization',
  trackSet: 'ca_voter_nominated',
  termYears: 4,
};
