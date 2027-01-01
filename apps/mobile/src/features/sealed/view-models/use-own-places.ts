import { useCallback, useMemo, useState } from 'react';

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

function rowsOf(keys: OwnKeys, pressed: ReadonlySet<string>): Rows {
  const { list, own, names, used } = keys;
  const leaving = new Set([...pressed, ...(keys.leaving ?? [])]);
  const places = placesOf({ list, own: own ?? '', names, used, leaving });
  // A place that is not on the list any more has no name left.
  const nameOf = new Map(places.map(({ id, name }) => [id, name]));
  const madeOn = Object.fromEntries(
    list.map(({ device, addedBy }) => [device, nameOf.get(addedBy ?? '') ?? null]),
  );
  return { places, passkeys: passkeysOf({ list, madeOn, leaving }) };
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
} {
  const { keys } = usePasskeyStanding(way);
  const [leaving, setLeaving] = useState(NONE);
  const [asked, setAsked] = useState<Asked | null>(null);
  const rows = useMemo(() => (keys === null ? NOTHING : rowsOf(keys, leaving)), [keys, leaving]);
  const { places, passkeys } = rows;
  const onAskRemove = useCallback(
    (id: string) => {
      way?.prepare();
      const place = places.find((one) => one.id === id);
      const passkey = passkeys.find((one) => one.id === id);
      const madeThere = keys?.list.filter(({ addedBy }) => addedBy === id) ?? [];
      if (place !== undefined) {
        setAsked({
          id,
          state: 'resting',
          name: place.name,
          passkeys: passkeys.filter((one) => madeThere.some(({ device }) => device === one.id)),
        });
      } else if (passkey !== undefined) {
        const name = { kind: 'passkey', addedAt: passkey.addedAt } as const;
        setAsked({ id, state: 'resting', name, passkeys: [] });
      }
    },
    [keys, passkeys, places, way],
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
  return { ...rows, keys, removing, onAskRemove };
}
