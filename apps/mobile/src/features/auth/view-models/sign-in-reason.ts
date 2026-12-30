import { signInPlaceOf } from '@citizenrun/shared';
import type { SignInPlace } from '@citizenrun/shared';

import type { PendingAction } from '@/lib/pending-action';

/** Why a visitor stands at sign-in: the private place they asked for, or the chat they want to join. */
export type SignInReason =
  | SignInPlace
  /** A press on Discuss: the row of the kept press names the office or the person. */
  | 'discuss';

/**
 * Worked out from the address and the kept press alone. Nothing is asked of the server, so a
 * conversation that exists and one that does not are told the same.
 */
export function signInReasonOf(
  next: string | null,
  kept: PendingAction['kind'] | null,
): SignInReason | null {
  if (kept === 'discuss_office' || kept === 'discuss_person') return 'discuss';
  // Another press has its own row, which says what waits.
  return kept === null ? signInPlaceOf(next) : null;
}
