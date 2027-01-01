import { useCallback, useEffect, useRef, useState } from 'react';

import { usePasskeyStanding } from '@/lib/chats-passkey';
import type { ChatsPasskey } from '@/lib/chats-passkey';
import { noteReminder } from '@/lib/reminder-rhythm';
import { useIsSigningInFirst } from '@/lib/sign-in-first';

import type { EncryptedAsk, UnlockState } from './unlock.types';

/** What a press on Send or Accept waits with. */
export type FirstChat = {
  /** The other person's name, or null for a group. */
  name: string | null;
  go: () => void;
  /** The page went before there was an answer: nothing that was written is lost. */
  onDropped?: () => void;
};

/**
 * The sheet at the first private chat somebody starts or accepts, where they have no passkey yet and one
 * can be made here. What they pressed goes on after it either way; without a passkey the reminder comes
 * on another day.
 */
export function useEncryptedAsk(
  way: ChatsPasskey | null,
  person: string | null,
): { vm: EncryptedAsk | null; onFirst: (first: FirstChat) => void } {
  const { hasPasskey, canMake } = usePasskeyStanding(way);
  const isNeeded = way !== null && hasPasskey === false && canMake;
  const isSigningIn = useIsSigningInFirst();
  const waiting = useRef<FirstChat | null>(null);
  // Asked once on a page, also where the text could not be sent and goes again.
  const [isAnswered, setIsAnswered] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [stage, setStage] = useState<UnlockState | 'unasked' | 'closed'>('unasked');

  const onFirst = useCallback(
    (first: FirstChat) => {
      if (!isNeeded || isAnswered) {
        first.go();
        return;
      }
      // One is asked about at a time.
      if (waiting.current !== null) {
        first.onDropped?.();
        return;
      }
      waiting.current = first;
      way.prepare();
      setName(first.name);
      setStage('resting');
    },
    [isAnswered, isNeeded, way],
  );
  const goOn = useCallback(() => {
    const first = waiting.current;
    waiting.current = null;
    setStage('closed');
    setIsAnswered(true);
    first?.go();
  }, []);
  const onMake = useCallback(() => {
    if (way === null) return;
    setStage('busy');
    way.make().then(
      (answer) => {
        if (waiting.current === null) return;
        if (answer === 'made') goOn();
        else setStage(answer === 'closed' ? 'resting' : answer);
      },
      () => {
        if (waiting.current !== null) setStage('failed');
      },
    );
  }, [goOn, way]);
  const onClose = useCallback(() => {
    if (waiting.current === null) return;
    if (person !== null) noteReminder(person, 'chats', new Date());
    goOn();
  }, [goOn, person]);
  // Where none can be made that keeps the chats, Continue goes on to the chat itself.
  const onContinue = stage === 'cannotHere' ? onClose : onMake;
  useEffect(
    () => () => {
      const first = waiting.current;
      waiting.current = null;
      first?.onDropped?.();
    },
    [],
  );

  const vm =
    stage === 'unasked'
      ? null
      : {
          open: stage !== 'closed' && !isSigningIn,
          name,
          state: stage === 'closed' ? ('resting' as const) : stage,
          onContinue,
          onClose,
        };
  return { vm, onFirst };
}
