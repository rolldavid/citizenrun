import { useCallback, useEffect, useState } from 'react';

import type { PendingAction } from '@/lib/pending-action';
import { storage } from '@/platform/storage';

/** How long the device keeps a press (D-1088): the storage rule drops it after this. */
export const KEPT_MS = 3_600_000;
/** The longest a wait may be off by: a sleeping device wakes to an old timer. */
const LOOK_AGAIN_MS = 30_000;

export type KeptAction = {
  action: PendingAction;
  /** True once the hour is over: the press is gone, and the person is told so. */
  tooOld: boolean;
};

type Seen = { action: PendingAction; savedAt: string };

function read(): Seen | null {
  const record = storage.get('action.pending');
  return record === null ? null : { action: record.action, savedAt: record.savedAt };
}

/**
 * The press a visitor made before signing up, for as long as sign-in and onboarding last. It only
 * looks: the press is taken once, by the code that finishes it. When the hour passes while a person
 * is on the way it answers `tooOld`; a press that was dropped for any other reason answers null.
 */
export function useKeptAction(): { kept: KeptAction | null; look: () => void } {
  const [seen, setSeen] = useState<Seen | null>(read);
  const [tooOld, setTooOld] = useState(false);

  const look = useCallback((): void => {
    const now = read();
    if (now !== null) {
      setTooOld(false);
      setSeen((before) => (before?.savedAt === now.savedAt ? before : now));
      return;
    }
    setSeen((before) => {
      const old = before !== null && Date.now() - Date.parse(before.savedAt) >= KEPT_MS;
      setTooOld(old);
      return old ? before : null;
    });
  }, []);

  const watching = seen !== null && !tooOld;
  useEffect(() => {
    if (!watching) return undefined;
    const timer = setInterval(look, LOOK_AGAIN_MS);
    return () => {
      clearInterval(timer);
    };
  }, [watching, look]);

  return { kept: seen === null ? null : { action: seen.action, tooOld }, look };
}
