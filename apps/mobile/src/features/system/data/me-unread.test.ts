import { describe, expect, it } from 'vitest';

import type { Me } from '@citizenrun/shared';

import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';

import { meQueryKey } from './me';
import { writeUnreadNotificationsToCache } from './me-unread';

describe('writeUnreadNotificationsToCache', () => {
  it('patches only the count', () => {
    const client = queryClient.get();
    const me = fixtureMe({ unreadNotifications: 5 });
    client.setQueryData<Me>(meQueryKey(), me);
    writeUnreadNotificationsToCache(client, 2);
    expect(client.getQueryData<Me>(meQueryKey())).toStrictEqual({ ...me, unreadNotifications: 2 });
  });

  it('does nothing without a cached Me', () => {
    const client = queryClient.get();
    writeUnreadNotificationsToCache(client, 2);
    expect(client.getQueryData(meQueryKey())).toBeUndefined();
    expect(client.getQueryCache().getAll()).toHaveLength(0);
  });
});
