import { onDemand } from '@/lib/on-demand';

import { useCode } from './screen-code';
import type { Code } from './screen-code';

// A private group is opened by few. What asks for its screen stands apart from what asks for the other
// private chats: each carries the names of all the files it needs.

const code = onDemand(() => import('./sealed-room'));

/** The screen of a private group, or how its code stands. */
export function useSealedRoom(): Code<Awaited<ReturnType<typeof code.load>>> {
  return useCode(code.useParts());
}
