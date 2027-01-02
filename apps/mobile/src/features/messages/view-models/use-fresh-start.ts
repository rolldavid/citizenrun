import { useCallback, useMemo, useState } from 'react';

import { useLentReauth, useReauth } from '@/features/auth';
import type { ReauthViewModel } from '@/features/auth';
import type { ChatsSeal } from '@/features/sealed';
import { useMe } from '@/features/system';
import { startOver } from '@/lib/chats-questions';
import type { DeviceNow } from '@/lib/chats-questions';
import type { OpenChats } from '@/lib/protected-chats';
import { signInFirst } from '@/lib/sign-in-first';

import { useSealedDevice } from '../data/use-sealed-chats';

type State = { open: boolean; busy: boolean; isBroken: boolean; isHere: boolean };
const SHUT: State = { open: false, busy: false, isBroken: false, isHere: false };

const detailOf = (error: unknown): unknown => (error as { detail?: unknown } | null)?.detail;
const codeOf = (error: unknown): unknown => (error as { code?: unknown } | null)?.code;

/** A press without the question before it: where there are no old chats, or it was answered already. */
export type Starting = { state: 'resting' | 'busy' | 'failed'; onStart: () => void };

/**
 * The sheet of a device whose account has its private chats elsewhere. Until two devices can be
 * connected, starting fresh is the one way on, after a new sign-in.
 */
export function useFreshStart(open: OpenChats): {
  sync: ChatsSeal['sync'];
  reauth: ReauthViewModel;
  /** `isHere`: this device has private chats and keeps them. */
  onSync: (isHere: boolean) => void;
  starting: Starting;
} {
  const { chats } = open;
  const device: DeviceNow | undefined = useSealedDevice(open).data;
  // As the page has it: a list that came since the press was drawn is another one's, and stays. Before this
  // device has answered nothing is given up either.
  const hasNone = device?.hasNoList !== false;
  const { me } = useMe();
  const reauth = useReauth();
  const vm = useLentReauth(reauth);
  const [state, setState] = useState<State | null>(null);
  const { run, openFor } = reauth;
  const isHere = state?.isHere === true;
  const begin = (): void => {
    setState({ open: true, busy: true, isBroken: false, isHere });
    startOver(chats, hasNone).then(
      () => {
        setState(SHUT);
      },
      (error: unknown) => {
        const detail = detailOf(error);
        if (detail === 'wait_after_return' || codeOf(error) === 'begun_elsewhere') {
          // It waits, and goes by itself. The page says until when, or that another place was first.
          setState(SHUT);
          return;
        }
        const asksAgain = detail === 'recent_sign_in_required';
        setState({ open: true, busy: false, isBroken: !asksAgain, isHere });
        if (asksAgain) openFor(begin);
      },
    );
  };
  const [starting, setStarting] = useState<Starting['state']>('resting');
  const start = useCallback(() => {
    const attempt = async (isSecond: boolean): Promise<Starting['state']> => {
      try {
        await startOver(chats, hasNone);
        return 'resting';
      } catch (error) {
        const detail = detailOf(error);
        if (detail === 'wait_after_return' || codeOf(error) === 'begun_elsewhere') return 'resting';
        if (isSecond || detail !== 'recent_sign_in_required') return 'failed';
        return (await signInFirst()) ? attempt(true) : 'resting';
      }
    };
    setStarting('busy');
    void attempt(false).then(setStarting);
  }, [chats, hasNone]);
  const onSync = useCallback((hasThemHere: boolean) => {
    setState({ ...SHUT, open: true, isHere: hasThemHere });
  }, []);
  const onClose = useCallback(() => {
    setState((was) => (was === null ? was : { ...was, open: false, busy: false }));
  }, []);
  return {
    onSync,
    starting: useMemo(() => ({ state: starting, onStart: start }), [start, starting]),
    reauth: vm,
    sync:
      state === null
        ? null
        : {
            // One sheet at a time: this one comes back once the sign-in has closed.
            open: state.open && !reauth.vm.open,
            isBusy: state.busy,
            isHere: state.isHere,
            isBroken: state.isBroken,
            onFresh: () => {
              run(me?.session.sensitiveActionsUntil ?? null, begin);
            },
            onClose,
          },
  };
}
