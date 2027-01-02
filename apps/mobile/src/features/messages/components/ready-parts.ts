import { loadMessageCatalogs } from '@citizenrun/shared';

import { onDemand } from '@/lib/on-demand';

// What draws the ready screens of Messages. Each is asked for as its screen mounts, beside the
// screen's own request, so a route carries its frame and its loading blocks on its first load
// (D-448). All stand in one module: on the web an import carries the names of the files it needs,
// and those are nearly the same ones each time.

/** A part with its words, so no key is ever drawn in their place. */
export async function withWords<P>(part: Promise<P>): Promise<P> {
  const [parts] = await Promise.all([part, loadMessageCatalogs()]);
  return parts;
}

/** The loaded list, the pane it stands in beside an open chat, and New chat. */
export const { load: loadInboxParts, useParts: useInboxParts } = onDemand(() =>
  withWords(import('../screens/inbox-parts')),
);
/** An open chat of each kind. */
export const { load: loadChatParts, useParts: useChatParts } = onDemand(() =>
  withWords(import('../screens/chat-parts')),
);
