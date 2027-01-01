import type { Me } from '@citizenrun/shared';

import { useMe } from '@/features/system';

import { mayHaveLostAll } from './use-lost-passkey';

/** One passkey and nothing else signs this person in: whoever loses it loses the account (D-1230). */
export function needsEmail(
  me: Pick<Me, 'email' | 'signInMethods' | 'passkeyCount' | 'waitingWayIn'>,
): boolean {
  return me.passkeyCount === 1 && mayHaveLostAll(me);
}

/** Whether the person here should be reminded of an email; false while nobody is known to be here. */
export function useNeedsEmail(): boolean {
  const { me } = useMe();
  return me !== null && needsEmail(me);
}
