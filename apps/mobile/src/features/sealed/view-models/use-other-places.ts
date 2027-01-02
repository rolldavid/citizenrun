import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { ChatsPasskey } from '@/lib/chats-passkey';
import {
  notePlacesAsked,
  notePlacesTold,
  placesNoteOf,
  usePlacesWrites,
} from '@/lib/chats-places-note';
import { useNow } from '@/lib/now';
import { wakeReminder } from '@/lib/reminder-rhythm';
import { useIsOnline } from '@/lib/view-models/query';

import { othersOf } from './from-core';
import type { NewPlace, OwnPlace, PlaceName, StillYours } from './places.types';
import { useOwnPlaces } from './use-own-places';

type Others = NonNullable<ReturnType<typeof othersOf>>;

const newestOf = (places: readonly OwnPlace[]): string | null =>
  places.reduce<string | null>(
    (newest, { addedAt }) => (newest === null || addedAt > newest ? addedAt : newest),
    null,
  );

function heldAt(person: string | null, _turn: string): ReturnType<typeof placesNoteOf> {
  return person === null ? {} : placesNoteOf(person);
}

/**
 * What the list of chats asks about the other places of somebody's private chats: once, right after a
 * passkey opened them here, which of them are still theirs; and later of each new one whether it was
 * them. `isHere`: the chats are open in this place.
 */
export function useOtherPlaces(
  way: ChatsPasskey | null,
  person: string | null,
  isHere: boolean,
): { stillYours: StillYours | null; added: NewPlace | null } {
  // The new place that the card asks about, for when it was taken off.
  const asked = useRef<OwnPlace | null>(null);
  const [removed, setRemoved] = useState<{ id: string; name: PlaceName } | null>(null);
  const onRemoved = useCallback((id: string) => {
    if (asked.current?.id === id) setRemoved(asked.current);
  }, []);
  const { places, passkeys, keys, removing, onAskRemove, onRemoveNow } = useOwnPlaces(
    way,
    onRemoved,
  );
  // What is kept changes by the answers given here, and by the passkey that opened the chats.
  const turn = `${String(usePlacesWrites())} ${String(isHere)}`;
  const { answeredFor, toldUntil } = useMemo(() => heldAt(person, turn), [person, turn]);
  const [shown, setShown] = useState<Others | null>(null);

  const isKnown = isHere && keys !== null && !keys.isUnsure;
  // The chats say that there is something to ask, whatever became of the page that opened them.
  const returned = keys?.returned ?? null;
  const returnOf = returned?.until ?? null;
  const usedPasskey = returned?.passkey ?? null;
  const isAsking = isKnown && returnOf !== null && returnOf !== answeredFor;
  const others = useMemo(
    () => (isAsking ? othersOf({ places, passkeys, usedPasskey, isUnsure: false }) : null),
    [isAsking, passkeys, places, usedPasskey],
  );
  // The sheet keeps its rows while it closes.
  if (others !== null && others !== shown) setShown(others);

  const newest = newestOf(places);
  const onAsked = useCallback(() => {
    if (person === null || returnOf === null) return;
    notePlacesAsked(person, returnOf);
    way?.settle();
    // They have just seen every one there is.
    if (newest !== null) notePlacesTold(person, newest);
  }, [newest, person, returnOf, way]);
  // Nothing is left to ask about, or there never was.
  const isDone = isAsking && others === null;
  useEffect(() => {
    if (isDone) onAsked();
  }, [isDone, onAsked]);
  // The chats stand in a second place: there is more to lose without a passkey.
  const secondAt = isKnown && places.length > 1 ? newest : null;
  useEffect(() => {
    if (person !== null && secondAt !== null) wakeReminder(person, new Date(secondAt));
  }, [person, secondAt]);

  const only = keys?.only ?? null;
  const until = only === null ? null : Date.parse(only.until);
  const nextChange = useCallback(
    (now: Date) => (until === null || until <= now.getTime() ? null : new Date(until)),
    [until],
  );
  const now = useNow(nextChange);
  const isHour = only !== null && Date.parse(only.until) > now.getTime();
  const isOnlyHere = isHour && only.isThis;
  const otherUntil = isHour && !only.isThis ? only.until : null;
  const isOffline = !useIsOnline();

  const own = places.find(({ isThis }) => isThis) ?? null;
  const from = toldUntil ?? own?.addedAt ?? null;
  const next = useMemo(() => {
    if (!isKnown || isAsking || from === null) return null;
    const addedHere = new Set(
      keys.list.filter(({ addedBy }) => addedBy === keys.own).map(({ device }) => device),
    );
    // The oldest first: each of them is told of.
    return (
      places
        .filter(
          ({ id, isThis, isLeaving, addedAt }) =>
            !isThis && !isLeaving && !addedHere.has(id) && addedAt > from,
        )
        .sort((a, b) => (a.addedAt < b.addedAt ? -1 : 1))[0] ?? null
    );
  }, [from, isAsking, isKnown, keys, places]);
  const onTold = useCallback(
    (place: OwnPlace) => {
      if (person !== null) notePlacesTold(person, place.addedAt);
    },
    [person],
  );

  const added = useMemo((): NewPlace | null => {
    const none = (): void => undefined;
    if (removed !== null) {
      // Until it is off the list it reads on, and the card says no more than that.
      const isGone = keys?.list.some(({ device }) => device === removed.id) === false;
      const now = places.find(({ id }) => id === removed.id)?.now ?? null;
      return {
        place: removed.name,
        state: isGone ? 'removed' : 'leaving',
        waitsUntil: isGone ? null : otherUntil,
        onNow:
          now == null
            ? null
            : {
                isBusy: now === 'busy',
                onPress: () => {
                  onRemoveNow(removed.id);
                },
              },
        removing,
        onGo: none,
        onNo: none,
        onClose: () => {
          setRemoved(null);
        },
      };
    }
    if (next === null) return null;
    return {
      place: next.name,
      state: 'new',
      removing,
      onGo: () => {
        onTold(next);
      },
      onNo: () => {
        asked.current = next;
        onAskRemove(next.id);
      },
      onClose: none,
    };
  }, [keys, next, onAskRemove, onRemoveNow, onTold, otherUntil, places, removed, removing]);

  return {
    added,
    stillYours:
      shown === null
        ? null
        : {
            ...(others ?? shown),
            open: others !== null,
            isOnlyHere,
            isOffline,
            removing: others === null ? null : removing,
            onAskRemove,
            onClose: onAsked,
          },
  };
}
