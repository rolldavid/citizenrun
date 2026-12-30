import { useMemo } from 'react';

import { onDemand } from '@/lib/on-demand';

// The code of open private chats, asked for by the screens of Chats where this device has any.

const code = onDemand(() => import('./sealed-parts'));
/** Loads the screens of open private chats, for what draws them at once. */
export const loadSealedScreens = code.load;

type SealedScreens =
  | { status: 'ready'; parts: Awaited<ReturnType<typeof code.load>> }
  | { status: 'loading' }
  | { status: 'error'; code: 'unavailable'; onRetry: () => void };

/** The screens of open private chats, or how their code stands. */
export function useSealedScreens(): SealedScreens {
  const { parts, failed, retry } = code.useParts();
  return useMemo(() => {
    if (parts !== null) return { status: 'ready', parts };
    return failed
      ? { status: 'error', code: 'unavailable', onRetry: retry }
      : { status: 'loading' };
  }, [parts, failed, retry]);
}
