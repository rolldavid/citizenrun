import type { Me } from '@citizenrun/shared';
import type { QueryClient } from '@tanstack/react-query';

import { meQueryKey } from './me';

/** Sets Me.unreadNotifications in the cached Me, leaving everything else; does nothing when Me is not cached. */
export function writeUnreadNotificationsToCache(client: QueryClient, unread: number): void {
  client.setQueryData<Me>(meQueryKey(), (me) =>
    me === undefined ? me : { ...me, unreadNotifications: unread },
  );
}
