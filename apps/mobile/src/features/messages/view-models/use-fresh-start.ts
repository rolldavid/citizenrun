import { useCallback, useState } from 'react';

import { useReauth } from '@/features/auth';
import type { ReauthViewModel } from '@/features/auth';
import type { ChatsSeal } from '@/features/sealed';
import { useMe } from '@/features/system';
import type { OpenChats } from '@/lib/protected-chats';

type State = { open: boolean; busy: boolean; isBroken: boolean; isHere: boolean };
const SHUT: State = { open: false, busy: false, isBroken: false, isHere: false };

const nothing = (): void => undefined;

function needsSignIn(error: unknown): boolean {
  return (error as { detail?: unknown }).detail === 'recent_sign_in_required';
}

/**
 * The sheet of a device whose account has its private chats elsewhere. Until two devices can be
 * connected, starting fresh is the one way on, after a new sign-in.
 */
export function useFreshStart({ chats }: OpenChats): {
  sync: ChatsSeal['sync'];
  reauth: ReauthViewModel;
  /** `isHere`: this device has private chats and keeps them. */
  onSync: (isHere: boolean) => void;
} {
  const { me } = useMe();
  const reauth = useReauth();
  const [state, setState] = useState<State | null>(null);
  const { run, openFor } = reauth;
  const isHere = state?.isHere === true;
  const begin = (): void => {
    setState({ open: true, busy: true, isBroken: false, isHere });
    chats.startFresh(null).then(
      () => {
        setState(SHUT);
      },
      (error: unknown) => {
        const asksAgain = needsSignIn(error);
        setState({ open: true, busy: false, isBroken: !asksAgain, isHere });
        if (asksAgain) openFor(begin);
      },
    );
  };
  const onSync = useCallback((hasThemHere: boolean) => {
    setState({ ...SHUT, open: true, isHere: hasThemHere });
  }, []);
  const onClose = useCallback(() => {
    setState((was) => (was === null ? was : { ...was, open: false, busy: false }));
  }, []);
  return {
    onSync,
    reauth: reauth.vm,
    sync:
      state === null
        ? null
        : {
            // One sheet at a time: this one comes back once the sign-in has closed.
            open: state.open && !reauth.vm.open,
            step: { kind: 'fresh', busy: state.busy, isHere: state.isHere },
            problem: state.isBroken ? 'broken' : null,
            onPasskey: null,
            onNoOther: nothing,
            onFresh: () => {
              run(me?.session.sensitiveActionsUntil ?? null, begin);
            },
            onKeep: nothing,
            onBack: onClose,
            onClose,
          },
  };
}
