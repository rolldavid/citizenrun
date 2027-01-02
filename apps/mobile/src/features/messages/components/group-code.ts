import { onDemand } from '@/lib/on-demand';

import { withWords } from './ready-parts';

// It stands apart from the other parts: an import carries the names of its files, and the list of chats
// needs none of these.

/** The sheet of a group: its members, its invitations and its name. Most chats have none. */
export const {
  load: loadGroupSheet,
  useParts: useGroupSheet,
  useAhead: useGroupSheetAhead,
} = onDemand(() => withWords(import('../screens/group-info')));
