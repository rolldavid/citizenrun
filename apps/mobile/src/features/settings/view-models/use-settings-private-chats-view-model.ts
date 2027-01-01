import { useCallback, useMemo, useState } from 'react';

import { useOwnPlaces } from '@/features/sealed';
import type { PlacesReady } from '@/features/sealed';
import { passkeyOf, usePasskeyStanding } from '@/lib/chats-passkey';
import type { ChatsPasskey } from '@/lib/chats-passkey';
import { useNow } from '@/lib/now';
import { usePrivateChats } from '@/lib/protected-chats';
import { useIsSigningInFirst } from '@/lib/sign-in-first';
import { useIsOnline } from '@/lib/view-models/query';

import type { SettingsPrivateChatsViewModel } from './settings-private-chats.types';

type Leaving = NonNullable<PlacesReady['leaving']>;

/** The question before the chats leave this place, and keeping them with a passkey instead. */
function useLeaving(way: ChatsPasskey | null): { leaving: Leaving | null; onAsk: () => void } {
  const { canMake } = usePasskeyStanding(way);
  const isSigningIn = useIsSigningInFirst();
  const [state, setState] = useState<Leaving['state'] | null>(null);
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
      },
      onKeep: !canMake
        ? null
        : () => {
            setState('keeping');
            way.make().then(
              (answer) => {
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
  }, [canMake, isBehind, isSigningIn, state, way]);
  return { leaving, onAsk };
}

/** The settings page of private chats: the places, the passkeys, and taking one off. */
export function useSettingsPrivateChatsViewModel(): SettingsPrivateChatsViewModel {
  const chats = usePrivateChats();
  const way = chats.status === 'open' ? passkeyOf(chats.open) : null;
  const { places, passkeys, keys, removing, onAskRemove } = useOwnPlaces(way);
  const { leaving, onAsk } = useLeaving(way);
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
