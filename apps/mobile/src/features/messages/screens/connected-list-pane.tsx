import { useGlobalSearchParams, usePathname } from 'expo-router';
import type { JSX } from 'react';

import { inboxRouteInputFor } from '../view-models/inbox.build';

import { LiveInbox } from './live-chats';

/**
 * The list pane of a wide screen, from the route: the inbox, with the open thread's row marked. It
 * stays mounted while threads change at its right, so its place in the list stays too.
 */
export function ConnectedListPane(): JSX.Element {
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ share?: string | string[] }>();
  const input = inboxRouteInputFor(pathname, params);
  return <LiveInbox input={input} variant="pane" />;
}
