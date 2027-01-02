import { useCallback, useEffect, useMemo, useState } from 'react';

import { usePasskeyStanding } from '@/lib/chats-passkey';
import type { ChatsPasskey, NoSecret, OwnKeys } from '@/lib/chats-passkey';

import { passkeysOf, placesOf } from './from-core';
import type { OwnPasskey, OwnPlace, PressState, RemovingPlace } from './places.types';

type Rows = { places: readonly OwnPlace[]; passkeys: readonly OwnPasskey[] };
type Asked = { id: string; state: PressState | NoSecret } & Pick<
  RemovingPlace,
  'name' | 'passkeys'
>;

const NOTHING: Rows = { places: [], passkeys: [] };
const NONE: ReadonlySet<string> = new Set();

function rowsOf(keys: OwnKeys, pressed: ReadonlySet<string>, hurrying: string | null): Rows {
  const { list, own, names, used } = keys;
  const leaving = new Set([...pressed, ...(keys.leaving ?? [])]);
  const nowOf = (id: string): Pick<OwnPlace, 'now'> =>
    pressed.has(id) || keys.hurried?.includes(id) !== true
      ? {}
      : { now: id === hurrying ? 'busy' : 'resting' };
  const places = placesOf({ list, own: own ?? '', names, used, leaving, nowOf });
  // A place that is not on the list any more has no name left.
  const nameOf = new Map(places.map(({ id, name }) => [id, name]));
  const madeOn = Object.fromEntries(
    list.map(({ device, addedBy }) => [device, nameOf.get(addedBy ?? '') ?? null]),
  );
  return { places, passkeys: passkeysOf({ list, madeOn, leaving, nowOf }) };
}

/**
 * The places where somebody's private chats are open and the passkeys that open them, and taking one
 * off. `keys` is null while they are not known. `onRemoved` hears of each that was taken off here, also where that waits.
 */
export function useOwnPlaces(
  way: ChatsPasskey | null,
  onRemoved?: (id: string) => void,
): Rows & {
  keys: OwnKeys | null;
  removing: RemovingPlace | null;
  onAskRemove: (id: string) => void;
  /** Takes off at once what waits for the end of an hour, with a touch. */
  onRemoveNow: (id: string) => void;
} {
  const { keys } = usePasskeyStanding(way);
  const [leaving, setLeaving] = useState(NONE);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [hurrying, setHurrying] = useState<string | null>(null);
  const rows = useMemo(
    () => (keys === null ? NOTHING : rowsOf(keys, leaving, hurrying)),
    [hurrying, keys, leaving],
  );
  // The window of the passkey has to open with the press itself.
  const canHurry = (keys?.hurried ?? []).length > 0;
  useEffect(() => {
    if (canHurry) way?.prepare();
  }, [canHurry, way]);
  const { places, passkeys } = rows;
  const ask = useCallback(
    (id: string, state: Asked['state'], with_: readonly OwnPasskey[]) => {
      const place = places.find((one) => one.id === id);
      const passkey = passkeys.find((one) => one.id === id);
      const name =
        place?.name ??
        (passkey === undefined ? null : ({ kind: 'passkey', addedAt: passkey.addedAt } as const));
      if (name !== null) setAsked({ id, state, name, passkeys: with_ });
    },
    [passkeys, places],
  );
  const onAskRemove = useCallback(
    (id: string) => {
      way?.prepare();
      const madeThere = keys?.list.filter(({ addedBy }) => addedBy === id) ?? [];
      ask(
        id,
        'resting',
        passkeys.filter((one) => madeThere.some(({ device }) => device === one.id)),
      );
    },
    [ask, keys, passkeys, way],
  );
  const onRemoveNow = useCallback(
    (id: string) => {
      if (way === null || hurrying !== null) return;
      setHurrying(id);
      way
        .remove([id])
        .then(
          (answer) => {
            if (answer === 'removed') setLeaving((now) => new Set([...now, id]));
            // The question says what did not go, and its button tries again.
            else if (answer !== 'waits' && answer !== 'closed') ask(id, answer, []);
          },
          () => {
            ask(id, 'failed', []);
          },
        )
        .finally(() => {
          setHurrying(null);
        });
    },
    [ask, hurrying, way],
  );
  const onCancel = useCallback(() => {
    setAsked(null);
  }, []);
  const id = asked?.id ?? null;
  const onConfirm = useCallback(
    (with_: readonly string[]) => {
      if (way === null || id === null) return;
      const ids = [id, ...with_];
      const stateIs = (state: PressState | NoSecret): void => {
        setAsked((now) => (now?.id === id ? { ...now, state } : now));
      };
      stateIs('busy');
      way.remove(ids).then(
        (answer) => {
          if (answer !== 'removed' && answer !== 'waits') {
            stateIs(answer === 'closed' ? 'resting' : answer);
            return;
          }
          // The list names what waits itself.
          if (answer === 'removed') setLeaving((now) => new Set([...now, ...ids]));
          setAsked((now) => (now?.id === id ? null : now));
          onRemoved?.(id);
        },
        () => {
          stateIs('failed');
        },
      );
    },
    [id, onRemoved, way],
  );
  const removing = useMemo(
    () =>
      asked === null
        ? null
        : {
            name: asked.name,
            passkeys: asked.passkeys,
            state: asked.state,
            onCancel,
            onConfirm,
          },
    [asked, onCancel, onConfirm],
  );
  return { ...rows, keys, removing, onAskRemove, onRemoveNow };
}
