import { useEffect, useRef } from 'react';

import { playHaptic } from '@/ui/haptic';

/**
 * A message that was not sent is felt once, when its send fails (DS-haptics). One that had already
 * failed when this thread was drawn plays nothing, and a retry that fails is felt again.
 */
export function useUnsentFelt(threadId: string, failed: readonly string[]): void {
  const before = useRef<{ threadId: string; ids: ReadonlySet<string> } | null>(null);
  useEffect(() => {
    const held = before.current;
    before.current = { threadId, ids: new Set(failed) };
    if (held === null || held.threadId !== threadId) return;
    if (failed.some((id) => !held.ids.has(id))) playHaptic('warning');
  }, [failed, threadId]);
}
