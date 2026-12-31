import { ApiError } from '@citizenrun/shared';
import type { Me } from '@citizenrun/shared';
import { useListChatDevices } from '@citizenrun/shared/api';

import { privateStandingOf } from '@/lib/protected-chats';

/** The server's answer for an account that never had a device. */
const NO_LIST = 404;

/**
 * Whether another phone or browser of the person holds private chats. While it is not known they count
 * as there: whoever is asked before those are removed is told so once too often, and never too rarely.
 */
export function useChatsElsewhere(me: Me | null): boolean {
  const canBe = me !== null && privateStandingOf(me) !== 'none';
  const { data, error } = useListChatDevices({ query: { enabled: canBe } });
  if (!canBe || (error instanceof ApiError && error.status === NO_LIST)) return false;
  return data?.devices.some(({ isThis }) => !isThis) ?? true;
}
