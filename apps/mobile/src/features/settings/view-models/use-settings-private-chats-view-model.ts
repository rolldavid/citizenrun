import { useCallback, useEffect, useMemo, useState } from 'react';

import { useOwnPlaces } from '@/features/sealed';
import type { PlacesReady } from '@/features/sealed';
import { passkeyOf, usePasskeyStanding } from '@/lib/chats-passkey';
import type { ChatsPasskey } from '@/lib/chats-passkey';
import { clearRemoveParam, replaceWith } from '@/lib/navigation';
import { useNow } from '@/lib/now';
import { usePrivateChats } from '@/lib/protected-chats';
import { useIsSigningInFirst } from '@/lib/sign-in-first';
import { useIsOnline } from '@/lib/view-models/query';

import type { SettingsPrivateChatsViewModel } from './settings-private-chats.types';

type Leaving = NonNullable<PlacesReady['leaving']>;

/** The question before the chats leave this place, and keeping them with a passkey instead. */
function useLeaving(
  way: ChatsPasskey | null,
  isAsked: boolean,
): { leaving: Leaving | null; onAsk: () => void } {
  const { canMake } = usePasskeyStanding(way);
  const isSigningIn = useIsSigningInFirst();
  const [state, setState] = useState<Leaving['state'] | null>(isAsked ? 'resting' : null);
  // The address asks anew where the page is open already.
  const [wasAsked, setWasAsked] = useState(isAsked);
  if (isAsked !== wasAsked) {
    setWasAsked(isAsked);
    if (isAsked) setState('resting');
  }
  useEffect(() => {
    if (isAsked) way?.prepare();
  }, [isAsked, way]);
  const [isBehind, setIsBehind] = useState(false);
  const onAsk = useCallback(() => {
    way?.prepare();
    setIsBehind(false);
    setState('resting');
  }, [way]);
  const leaving = useMemo((): Leaving | null => {
    if (state === null || way === null || isSigningIn) return null;
    return {
      state,
      isBehind,
      onCancel: () => {
        setState(null);
        if (isAsked) clearRemoveParam();
      },
      onKeep: !canMake
        ? null
        : () => {
            setState('keeping');
            way.make().then(
              (answer) => {
                if (answer === 'made' && isAsked) clearRemoveParam();
                setState(answer === 'made' ? null : answer === 'closed' ? 'resting' : answer);
              },
              () => {
                setState('failed');
              },
            );
          },
      onConfirm: () => {
        setState('busy');
        way.leave(isBehind).then(
          (answer) => {
            setIsBehind(answer === 'behind');
            setState(answer === 'left' ? null : 'resting');
          },
          () => {
            setState('failed');
          },
        );
      },
    };
  }, [canMake, isAsked, isBehind, isSigningIn, state, way]);
  return { leaving, onAsk };
}

/** The settings page of private chats: the places, the passkeys, and taking one off. */
export function useSettingsPrivateChatsViewModel(
  asksToLeave = false,
): SettingsPrivateChatsViewModel {
  const chats = usePrivateChats();
  const way = chats.status === 'open' ? passkeyOf(chats.open) : null;
  const { places, passkeys, keys, removing, onAskRemove } = useOwnPlaces(way);
  const { leaving, onAsk } = useLeaving(way, asksToLeave);
  const { hasPasskey } = usePasskeyStanding(way);
  // This place is not one of them, or no longer: there is nothing here to show or to change.
  const isAbsent =
    chats.status === 'closed' ||
    (chats.status === 'open' && (way === null || (keys?.own == null && hasPasskey !== null)));
  useEffect(() => {
    if (isAbsent) replaceWith('/settings');
  }, [isAbsent]);
  const isOnline = useIsOnline();
  const only = keys?.only ?? null;
  const until = only === null || only.isThis ? null : only.until;
  const nextChange = useCallback(
    (now: Date) => (until === null || Date.parse(until) <= now.getTime() ? null : new Date(until)),
    [until],
  );
  const now = useNow(nextChange);

  if (chats.status === 'failed') {
    return { status: 'error', code: 'unavailable', onRetry: chats.onRetry };
  }
  if (way === null || keys === null) return { status: 'loading' };
  return {
    status: 'ready',
    refreshing: false,
    stale: !isOnline,
    data: {
      places,
      passkeys,
      isUnsure: keys.isUnsure,
      waitsUntil: until !== null && Date.parse(until) > now.getTime() ? until : null,
      removing,
      leaving,
      // Connecting two devices comes later, and the scanner with it.
      scan: null,
      onScan: null,
      onAskRemove,
      onAskLeave: onAsk,
    },
  };
}
