import { useCallback, useEffect, useMemo, useState } from 'react';

import { useOwnPlaces } from '@/features/sealed';
import type { PlacesReady } from '@/features/sealed';
import { useMe } from '@/features/system';
import { usePasskeyStanding } from '@/lib/chats-passkey';
import type { ChatsPasskey } from '@/lib/chats-passkey';
import { clearRemoveParam, replaceWith } from '@/lib/navigation';
import { useNow } from '@/lib/now';
import { useHasWaiting } from '@/lib/use-has-waiting';
import { useIsSigningInFirst } from '@/lib/sign-in-first';
import { useIsOnline } from '@/lib/view-models/query';

import type { SettingsPrivateChatsViewModel } from './settings-private-chats.types';
import { useChatsHere } from './use-chats-here';

type Leaving = NonNullable<PlacesReady['leaving']>;

/** The question before the chats leave this place, and keeping them with a passkey instead. */
function useLeaving(
  way: ChatsPasskey | null,
  person: string | null,
  isAsked: boolean,
  onRemoveHere: (() => void) | null,
): { leaving: Leaving | null; onAsk: () => void } {
  const { canMake, hasPasskey } = usePasskeyStanding(way);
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
  const isWaiting = useHasWaiting(person, state !== null);
  // Without a passkey there is no copy: what the encryption holds back for is a text that waits.
  const hasUnsent = hasPasskey === false && (isWaiting || isBehind);
  // The server did not take it: what is here can go all the same.
  const [isRefused, setIsRefused] = useState(false);
  const onAsk = useCallback(() => {
    way?.prepare();
    setIsBehind(false);
    setIsRefused(false);
    setState('resting');
  }, [way]);
  const leaving = useMemo((): Leaving | null => {
    if (state === null || way === null || isSigningIn) return null;
    return {
      state,
      isBehind,
      hasUnsent,
      onHere: isRefused ? onRemoveHere : null,
      onCancel: () => {
        // Where the press before failed it is not known whether the wish is still kept.
        if (state === 'failed' && isRefused) way.stay().catch(() => undefined);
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
        way.leave(isBehind || hasUnsent).then(
          (answer) => {
            const isDone = answer === 'left' || answer === 'goes';
            const isNotTaken = answer === 'offline' || answer === 'refused';
            // Once it was said, it stands before every way to go on.
            if (answer === 'behind' || answer === 'refused') setIsBehind(true);
            setIsRefused(isNotTaken);
            setState(isDone ? null : isNotTaken ? 'refused' : 'resting');
          },
          () => {
            setIsBehind(true);
            setIsRefused(true);
            setState('failed');
          },
        );
      },
    };
  }, [canMake, hasUnsent, isAsked, isBehind, isRefused, isSigningIn, onRemoveHere, state, way]);
  return { leaving, onAsk };
}

/** The settings page of private chats: the places, the passkeys, and taking one off. */
export function useSettingsPrivateChatsViewModel(
  asksToLeave = false,
): SettingsPrivateChatsViewModel {
  const { me } = useMe();
  const { chats, way, isPlace, onRemove } = useChatsHere(me);
  const { places, passkeys, keys, removing, onAskRemove, onRemoveNow } = useOwnPlaces(way);
  const { leaving, onAsk } = useLeaving(way, me?.id ?? null, asksToLeave, onRemove);
  // It is not one of them, or no longer: there is nothing here to show or to change.
  const isAbsent = isPlace === false;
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
      onRemoveNow,
      onAskLeave: onAsk,
    },
  };
}
