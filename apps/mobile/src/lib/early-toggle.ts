import { useEffect, useRef, useState } from 'react';

import { useAssumedPresence, useFramePresence } from '@/lib/session-state';
import { useViewerPresence } from '@/lib/viewer';

export type EarlyToggle = {
  /** What to show in place of the value: what was asked for on a page written for an account. */
  shown: boolean | null;
  /** Takes a press while it is not known who is here; false when it is, and the press is the caller's. */
  take: (asked: boolean) => boolean;
};

/**
 * A press on Follow or Bookmark from before it is known who is here. It shows at once and waits, as no
 * request goes out for anybody until then. `send` does it for the person who is here, `ask` leads a
 * visitor to an account. `of` names the item the control belongs to; a press on it goes with its page.
 */
export function useEarlyToggle(
  of: string | null,
  /** Whether the page has the person: null while it is not known. */
  isHere: boolean | null,
  { send, ask }: { send: (asked: boolean) => void; ask: () => void },
): EarlyToggle {
  const forAccount = useFramePresence() === 'present';
  const [wish, setWish] = useState<{ of: string; asked: boolean } | null>(null);
  const done = useRef<typeof wish>(null);
  useEffect(() => {
    if (wish === null || isHere === null || done.current === wish) return;
    done.current = wish;
    if (wish.of === of) {
      if (isHere) send(wish.asked);
      else ask();
    }
    // Only once the value itself has changed: the control never shows the old one in between.
    setTimeout(() => {
      setWish((now) => (now === wish ? null : now));
    }, 0);
  }, [wish, isHere, of, send, ask]);
  return {
    shown: wish !== null && wish.of === of && forAccount ? wish.asked : null,
    take: (asked) => {
      if (isHere !== null || of === null) return false;
      setWish({ of, asked });
      return true;
    },
  };
}

/** Whether a person with an account is here, by what the page itself knows of them; null until known. */
export function useIsHere(signedIn: boolean): boolean | null {
  const saidSignedOut = useViewerPresence() === 'signedOut';
  const nobody = useAssumedPresence() === 'absent' || saidSignedOut;
  return signedIn ? true : nobody ? false : null;
}
