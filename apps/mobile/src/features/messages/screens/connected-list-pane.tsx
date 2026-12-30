import { useGlobalSearchParams, usePathname } from 'expo-router';
import { useState } from 'react';
import type { JSX } from 'react';

import { InboxListPane } from '../components/inbox-list-pane';
import { inboxRouteInputFor } from '../view-models/inbox.build';
import { useInboxViewModel } from '../view-models/use-inbox-view-model';

/**
 * The list pane of a wide screen, from the route: the inbox or Requests, with the open thread's row
 * marked. On a thread's route nothing names a box, so the pane keeps the one shown last in this
 * visit, and the inbox where the visit began on a thread. It stays mounted while threads change at
 * its right, so its place in the list stays too.
 */
export function ConnectedListPane(): JSX.Element {
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ share?: string | string[] }>();
  const [lastBox, setLastBox] = useState<'inbox' | 'requests'>('inbox');
  const input = inboxRouteInputFor(pathname, params, lastBox);
  if (input.box !== lastBox) {
    setLastBox(input.box);
  }
  const vm = useInboxViewModel(input);
  return <InboxListPane vm={vm} box={input.box} variant="pane" />;
}
