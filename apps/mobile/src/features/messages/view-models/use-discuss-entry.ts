import type { ErrorCode } from '@citizenrun/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

import { openDiscussion } from '@/lib/discuss';
import type { DiscussionSubject } from '@/lib/discuss';
import { holdSession } from '@/lib/session-generation';

export type { DiscussionSubject } from '@/lib/discuss';

/** What a press came to where no chat opened. */
export type DiscussRefusal =
  | { status: 'left' | 'full'; onAgain: () => void }
  | { status: 'paused' | 'unavailable' }
  | { status: 'failed'; code: ErrorCode };

type Entry = {
  /** A press is on its way: a second one joins it. */
  busy: RefObject<boolean>;
  mounted: RefObject<boolean>;
  latest: RefObject<{
    subject: DiscussionSubject;
    inFront: boolean;
    onRefused: (refusal: DiscussRefusal) => void;
  }>;
  onOpening: (opening: boolean) => void;
};

/** Asks for a subject's chat, and says what came of it. It stands outside the hook because it calls itself. */
function join(asked: DiscussionSubject, rejoin: boolean, entry: Entry): void {
  const { busy, mounted, latest } = entry;
  if (busy.current) return;
  busy.current = true;
  entry.onOpening(true);
  const isSameSession = holdSession();
  const isWanted = (): boolean =>
    mounted.current &&
    latest.current.inFront &&
    latest.current.subject.id === asked.id &&
    isSameSession();
  void openDiscussion(asked, { rejoin, isWanted })
    .catch(() => ({ status: 'failed', code: 'internal' }) as const)
    .then((outcome) => {
      busy.current = false;
      if (!mounted.current) return;
      entry.onOpening(false);
      const now = latest.current;
      if (!isWanted()) return;
      switch (outcome.status) {
        case 'joined':
        case 'signIn':
          // Another screen is open.
          return;
        case 'left_before':
          now.onRefused({
            status: 'left',
            onAgain: () => {
              if (isWanted()) join(asked, true, entry);
            },
          });
          return;
        case 'full':
          now.onRefused({
            status: 'full',
            onAgain: () => {
              if (isWanted()) join(asked, rejoin, entry);
            },
          });
          return;
        case 'paused':
        case 'unavailable':
        case 'failed':
          now.onRefused(outcome);
      }
    });
}

/**
 * The entry into an office's or a person's discussion from their page. Drawing it asks the server
 * nothing: the press alone joins, and a repeated press finds the same membership.
 */
export function useDiscussEntry(
  subject: DiscussionSubject,
  /** Whether the page is the one in front: nothing opens or is said over another. */
  inFront: boolean,
  onRefused: (refusal: DiscussRefusal) => void,
): { opening: boolean; onPress: () => void } {
  const [opening, setOpening] = useState(false);
  const busy = useRef(false);
  // The page may be another subject's, or gone, once the answer is here.
  const latest = useRef({ subject, inFront, onRefused });
  const mounted = useRef(true);
  useEffect(() => {
    latest.current = { subject, inFront, onRefused };
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const onPress = useCallback(() => {
    join(latest.current.subject, false, { busy, mounted, latest, onOpening: setOpening });
  }, []);
  return { opening, onPress };
}
