import { movedPath } from '@citizenrun/shared';
import { markNotificationsRead } from '@citizenrun/shared/api';

import type { PushData } from '@/platform/push';

import { safeInternalPath } from './navigation';

/** The in-app path a push opens: its url when safe, otherwise the first page. An old address is led on. */
export function pushTarget(data: PushData): string {
  const path = safeInternalPath(data.url);
  return movedPath(path) ?? path;
}

/** Marks the push's notification group read through E-NOTIF-02 and answers the new unread count, or null on any failure. */
export async function markPushRead(nid: string): Promise<number | null> {
  try {
    const answer = await markNotificationsRead({ ids: [nid] });
    return answer.unread;
  } catch {
    // An id of another person's row is ignored by the server; a 401 goes through the client's onUnauthorized.
    return null;
  }
}
