import { useMemo } from 'react';

import { onDemand } from '@/lib/on-demand';

// The code of open private chats, asked for by the screens of Chats where this device has any.

const code = onDemand(() => import('./sealed-parts'));
/** Loads the screens of open private chats, for what draws them at once. */
export const loadSealedScreens = code.load;

// A private group is opened by few, and its screen is asked for by itself.
const roomCode = onDemand(() => import('./sealed-room'));

type Code<Parts> =
  | { status: 'ready'; parts: Parts }
  | { status: 'loading' }
  | { status: 'error'; code: 'unavailable'; onRetry: () => void };

function useCode<Parts>({
  parts,
  failed,
  retry,
}: {
  parts: Parts | null;
  failed: boolean;
  retry: () => void;
}): Code<Parts> {
  return useMemo(() => {
    if (parts !== null) return { status: 'ready', parts };
    return failed
      ? { status: 'error', code: 'unavailable', onRetry: retry }
      : { status: 'loading' };
  }, [parts, failed, retry]);
}

/** The screens of open private chats, or how their code stands. */
export function useSealedScreens(): Code<Awaited<ReturnType<typeof code.load>>> {
  return useCode(code.useParts());
}

/** The screen of a private group, or how its code stands. */
export function useSealedRoom(): Code<Awaited<ReturnType<typeof roomCode.load>>> {
  return useCode(roomCode.useParts());
}
