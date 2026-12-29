import { unnamedSeatLines } from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';

import type { ProofCtx } from '@/ui/present';

import { OFFICE_TEST_IDS } from './office-test-ids';

export type UnnamedSeats = { seats: string; reason: string; testID: string };

/**
 * Why seats of the office have no name (`unnamedSeats`): for each reason the seats and one plain
 * line. Empty for an office without an answer: that a name is not known says nothing of the seat.
 */
export function presentUnnamedSeats(
  office: OfficeDetail,
  t: TFunction,
  ctx: Pick<ProofCtx, 'locale'>,
): UnnamedSeats[] {
  return unnamedSeatLines(office, t, ctx.locale).map(({ seats, reason }, index) => ({
    seats,
    reason,
    testID: `${OFFICE_TEST_IDS.unnamedSeats}-${String(index + 1)}`,
  }));
}
