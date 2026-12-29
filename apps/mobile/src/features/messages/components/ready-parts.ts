import { loadMessageCatalogs } from '@citizenrun/shared';

import { onDemand } from '@/lib/on-demand';

// What draws the ready screens of Messages. Each is asked for as its screen mounts, beside the
// screen's own request, so a route carries its frame and its loading blocks on its first load
// (D-448). All stand in one module: on the web an import carries the names of the files it needs,
// and those are nearly the same ones each time.

/** A part with its words, so no key is ever drawn in their place. */
async function withWords<P>(part: Promise<P>): Promise<P> {
  const [parts] = await Promise.all([part, loadMessageCatalogs()]);
  return parts;
}

export const { load: loadInboxReady, useParts: useInboxReady } = onDemand(() =>
  withWords(import('./inbox-ready')),
);
export const { load: loadThreadReady, useParts: useThreadReady } = onDemand(() =>
  withWords(import('./thread-ready')),
);
export const { load: loadRoomReady, useParts: useRoomReady } = onDemand(() =>
  withWords(import('./room-ready')),
);
/** The list beside an open chat, which only a wide screen has. */
export const { load: loadListPane, useParts: useListPane } = onDemand(
  () => import('../screens/connected-list-pane'),
);
/** New chat, which comes with the first press on it. */
export const { load: loadNewChat, useParts: useNewChat } = onDemand(() =>
  withWords(import('../screens/new-chat')),
);
