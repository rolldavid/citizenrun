import { useMemo } from 'react';

import type { PartsLoad } from '@/lib/on-demand';

/** The code of a screen that is asked for by itself, or how it stands. */
export type Code<Parts> =
  | { status: 'ready'; parts: Parts }
  | { status: 'loading' }
  | { status: 'error'; code: 'unavailable'; onRetry: () => void };

export function useCode<Parts>({ parts, failed, retry }: PartsLoad<Parts>): Code<Parts> {
  return useMemo(() => {
    if (parts !== null) return { status: 'ready', parts };
    return failed
      ? { status: 'error', code: 'unavailable', onRetry: retry }
      : { status: 'loading' };
  }, [parts, failed, retry]);
}
