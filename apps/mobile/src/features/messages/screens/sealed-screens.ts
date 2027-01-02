import { onDemand } from '@/lib/on-demand';

import { useCode } from './screen-code';
import type { Code } from './screen-code';

// The code of open private chats, asked for by the screens of Chats where this device has any.

const code = onDemand(() => import('./sealed-parts'));
/** Loads the screens of open private chats, for what draws them at once. */
export const loadSealedScreens = code.load;

/** The screens of open private chats, or how their code stands. */
export function useSealedScreens(): Code<Awaited<ReturnType<typeof code.load>>> {
  return useCode(code.useParts());
}
