import { useEffect } from 'react';

import { useScreenFocused } from '@/lib/navigation';

import { keepClips } from './clips';

/** Nothing plays on once the chat is no longer the page in front. */
export function useClipsEnd(): void {
  const inFront = useScreenFocused();
  useEffect(() => {
    if (!inFront) return undefined;
    return () => {
      keepClips([]);
    };
  }, [inFront]);
}
