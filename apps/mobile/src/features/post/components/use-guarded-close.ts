import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * The close of a large dialog that another dialog may stand over. Opening a second dialog asks
 * the first to close, since one is open at a time; while `held` is true that request is the
 * second dialog arriving, not the person leaving, and nothing is closed. What is held is read at
 * the moment of the request, so a request made as the second dialog mounts is already refused.
 */
export function useGuardedClose(held: boolean, close: () => void): () => void {
  const latest = useRef({ held, close });
  // Before any effect of this commit runs: the dialog that opens registers in one.
  useLayoutEffect(() => {
    latest.current = { held, close };
  });
  return useCallback(() => {
    if (!latest.current.held) {
      latest.current.close();
    }
  }, []);
}
