import { useCallback, useState } from 'react';

import { usePasskeyStanding } from './chats-passkey';
import type { ChatsPasskey, NoSecret } from './chats-passkey';
import { useIsSigningInFirst } from './sign-in-first';

type State = {
  open: boolean;
  busy: 'keep' | 'leave' | null;
  isFailed: boolean;
  /** The passkey that was used keeps no chats. */
  cannot?: NoSecret | null;
};
const SHUT: State = { open: false, busy: null, isFailed: false };
const ASKED: State = { ...SHUT, open: true };

/** The question before the private chats of somebody without a passkey are left behind. */
export type KeepFirst = State & { onClose: () => void; onKeep: () => void; onLeave: () => void };

/**
 * Asks somebody without a passkey to keep their chats, before what they pressed goes on. `onAsk` is null
 * where there is nothing to ask: they have one, none can be made here, or it is not known.
 */
export function useKeepFirst(
  way: ChatsPasskey | null,
  leave: () => void | Promise<void>,
): { vm: KeepFirst; onAsk: (() => void) | null } {
  const { hasPasskey, canMake } = usePasskeyStanding(way);
  const isSigningIn = useIsSigningInFirst();
  const [state, setState] = useState(SHUT);
  const onAsk = useCallback(() => {
    way?.prepare();
    setState(ASKED);
  }, [way]);
  const onClose = useCallback(() => {
    setState((now) => (now.busy === null ? SHUT : now));
  }, []);
  const onKeep = useCallback(() => {
    if (way === null) return;
    setState({ ...ASKED, busy: 'keep' });
    way.make().then(
      (answer) => {
        // The person stays signed in. A window they closed changes nothing.
        setState(
          answer === 'made' ? SHUT : { ...ASKED, cannot: answer === 'closed' ? null : answer },
        );
      },
      () => {
        setState({ ...ASKED, isFailed: true });
      },
    );
  }, [way]);
  const onLeave = useCallback(() => {
    setState({ ...ASKED, busy: 'leave' });
    Promise.resolve()
      .then(leave)
      .then(
        () => {
          setState(SHUT);
        },
        () => {
          setState({ ...ASKED, isFailed: true });
        },
      );
  }, [leave]);
  const isAsked = way !== null && hasPasskey === false && canMake;
  return {
    vm: { ...state, open: state.open && !isSigningIn, onClose, onKeep, onLeave },
    onAsk: isAsked ? onAsk : null,
  };
}
