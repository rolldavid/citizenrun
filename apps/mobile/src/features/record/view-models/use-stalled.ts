import { useCallback, useEffect, useState } from 'react';

/** How long an answer is waited for: past it the page no longer stands still for it. */
const WAIT_MS = 5_000;

/**
 * Whether an answer has been waited for too long. `waitsFor` names it, null for none that is awaited;
 * `again` waits once more. An answer that comes late is still an answer.
 */
export function useStalled(waitsFor: string | null): { stalled: boolean; again: () => void } {
  const [stalledFor, setStalledFor] = useState<string | null>(null);
  // Another answer, or the same one asked for once more, is waited for from the start.
  if (stalledFor !== null && stalledFor !== waitsFor) setStalledFor(null);
  const stalled = waitsFor !== null && stalledFor === waitsFor;
  useEffect(() => {
    if (waitsFor === null || stalled) return undefined;
    const timer = setTimeout(() => {
      setStalledFor(waitsFor);
    }, WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [waitsFor, stalled]);
  const again = useCallback(() => {
    setStalledFor(null);
  }, []);
  return { stalled, again };
}
