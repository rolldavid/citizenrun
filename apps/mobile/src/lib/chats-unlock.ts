import { useCallback, useMemo, useSyncExternalStore } from 'react';

import type { ChatsPasskey, NoSecret } from './chats-passkey';
import { notePlacesAsk } from './chats-places-note';

// Opening the private chats in a browser that does not have them. The list of chats and an open chat both
// offer it, so how the press stands is one for the two.

/** 'opening': the passkey fitted, and the chats are on their way. */
export type OpeningState = 'resting' | 'busy' | 'failed' | 'opening' | NoSecret;

type Press = { state: OpeningState; listeners: Set<() => void> };
const presses = new WeakMap<ChatsPasskey, Press>();

function pressOf(way: ChatsPasskey): Press {
  const known = presses.get(way);
  if (known !== undefined) return known;
  const press: Press = { state: 'resting', listeners: new Set() };
  presses.set(way, press);
  return press;
}

function tell(press: Press, state: OpeningState): void {
  if (press.state === state) return;
  press.state = state;
  for (const listener of [...press.listeners]) listener();
}

/** `isPressed`: whoever did not ask for it hears nothing where it does not open. */
function openChats(
  way: ChatsPasskey,
  person: string,
  open: ChatsPasskey['open'],
  isPressed: boolean,
): void {
  const press = pressOf(way);
  if (press.state === 'busy' || press.state === 'opening') return;
  tell(press, 'busy');
  const failed = isPressed ? 'failed' : 'resting';
  open().then(
    (answer) => {
      if (answer === 'closed') tell(press, 'resting');
      else if (typeof answer === 'string') tell(press, answer);
      else if (!answer.opens) tell(press, failed);
      else {
        // Asked once the chats are here, and also after a reload.
        notePlacesAsk(person, answer.passkey);
        tell(press, 'opening');
      }
    },
    () => {
      tell(press, failed);
    },
  );
}

/** Opens them by the touch that has signed the person in: nothing is pressed for it. */
export function openWithSignIn(
  way: ChatsPasskey,
  person: string,
  open: ChatsPasskey['open'],
): void {
  openChats(way, person, open, false);
}

export type Opening = { state: OpeningState; onOpen: () => void; onArrived: () => void };

const none = (): void => undefined;

export function useOpening(way: ChatsPasskey | null, person: string | null): Opening {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (way === null) return none;
      const { listeners } = pressOf(way);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    [way],
  );
  const read = (): OpeningState => (way === null ? 'resting' : pressOf(way).state);
  const state = useSyncExternalStore(subscribe, read, () => 'resting' as const);
  return useMemo(
    () => ({
      state,
      onOpen: () => {
        if (way !== null && person !== null) openChats(way, person, way.open, true);
      },
      onArrived: () => {
        if (way !== null) tell(pressOf(way), 'resting');
      },
    }),
    [person, state, way],
  );
}

let leadsTo: (() => void) | null = null;

/** Where "New chat" leads instead, while the chats are locked. */
export const lockedChats = {
  get: (): (() => void) | null => leadsTo,
  /** Returns what takes it back. */
  set: (lead: () => void): (() => void) => {
    leadsTo = lead;
    return () => {
      if (leadsTo === lead) leadsTo = null;
    };
  },
};
