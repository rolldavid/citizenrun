import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useSyncExternalStore } from 'react';

import type { ChatsPasskey, NoSecret } from './chats-passkey';
import { noteChatsBack } from './chats-places-note';
import { isPausedNow } from './chats-questions';
import { liveKeys } from './realtime/query-keys';
import type { ChatsSecret } from '@/platform/passkey';
import { queryClient } from '@/platform/query-client';

// Opening the private chats in a browser that does not have them. The list of chats and an open chat both
// offer it, so how the press stands is one for the two.

/**
 * 'opening': the passkey fitted, and the chats are on their way. 'paused': the server opens none just now, so
 * nobody is led to give them up meanwhile.
 */
export type OpeningState = 'resting' | 'busy' | 'failed' | 'paused' | 'opening' | NoSecret;

/** A touch that has signed somebody in with the passkey of another device, and may open their chats. */
type Offer = { secret: ChatsSecret; open: ChatsPasskey['open']; stop: () => void };

type Press = {
  state: OpeningState;
  offer: Offer | null;
  listeners: Set<() => void>;
  /** Ends the newest pause. */
  pause?: ReturnType<typeof setTimeout>;
};
const presses = new WeakMap<ChatsPasskey, Press>();

function pressOf(way: ChatsPasskey): Press {
  const known = presses.get(way);
  if (known !== undefined) return known;
  const press: Press = { state: 'resting', offer: null, listeners: new Set() };
  presses.set(way, press);
  return press;
}

function heard({ listeners }: Press): void {
  for (const listener of [...listeners]) listener();
}

function tell(press: Press, state: OpeningState): void {
  if (press.state === state) return;
  press.state = state;
  heard(press);
}

/** Nothing is left of it, and nobody is asked any more. */
export function dropOffer(way: ChatsPasskey): void {
  const press = pressOf(way);
  const { offer } = press;
  if (offer === null) return;
  press.offer = null;
  offer.stop();
  offer.secret.drop();
  heard(press);
}

/**
 * The touch that has signed the person in came from another device, so this may be somebody else's
 * browser: they are asked first. The secret waits for the answer, and the question goes with it.
 */
export function askWithSignIn(
  way: ChatsPasskey,
  secret: ChatsSecret,
  open: ChatsPasskey['open'],
): void {
  dropOffer(way);
  const press = pressOf(way);
  const left = secret.leftMs;
  if (left === 0 || press.state !== 'resting') {
    secret.drop();
    return;
  }
  const timer = setTimeout(() => {
    dropOffer(way);
  }, left);
  const stop = (): void => {
    clearTimeout(timer);
  };
  press.offer = { secret, open, stop };
  heard(press);
}

/** What a press opens them with: the touch that waits, or a new one. */
function touchOf(way: ChatsPasskey): ChatsPasskey['open'] {
  const press = pressOf(way);
  const { offer } = press;
  if (offer === null || offer.secret.leftMs === 0) {
    dropOffer(way);
    return way.open;
  }
  press.offer = null;
  offer.stop();
  heard(press);
  return offer.open;
}

/** Me speaks of a pause only once it has lasted for a minute. From then on it is believed again. */
export const PAUSE_TOLD_MS = 70_000;

/** It ends by itself: somebody whose passkey is lost has nothing to press that would end it. */
function paused(press: Press): void {
  tell(press, 'paused');
  clearTimeout(press.pause);
  press.pause = setTimeout(() => {
    void queryClient
      .get()
      .invalidateQueries({ queryKey: liveKeys.me() })
      .finally(() => {
        if (press.state === 'paused') tell(press, 'resting');
      });
  }, PAUSE_TOLD_MS);
}

/** `isPressed`: whoever did not ask for it hears nothing where it does not open. */
function openChats(
  way: ChatsPasskey,
  person: string,
  open: ChatsPasskey['open'],
  isPressed: boolean,
): void {
  const press = pressOf(way);
  const before = press.state;
  if (before === 'busy' || before === 'opening') return;
  tell(press, 'busy');
  const failed = isPressed ? 'failed' : 'resting';
  open().then(
    (answer) => {
      // The server was not asked: what it said before stands.
      if (answer === 'closed') tell(press, before === 'paused' ? 'paused' : 'resting');
      else if (typeof answer === 'string') tell(press, answer);
      else if (!answer.opens) tell(press, failed);
      else {
        if (answer.wasHere !== true) noteChatsBack(person);
        tell(press, 'opening');
      }
    },
    (error: unknown) => {
      if (isPausedNow(error)) paused(press);
      else tell(press, failed);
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

export type Opening = {
  state: OpeningState;
  /** Whether the person is asked to open them with the touch that has signed them in. */
  isAsked: boolean;
  onOpen: () => void;
  onNotNow: () => void;
  onArrived: () => void;
};

const none = (): void => undefined;

/** `isKept`: whether the server lets passkeys open chats now, as far as the page knows without asking. */
export function useOpening(
  way: ChatsPasskey | null,
  person: string | null,
  isKept: boolean,
): Opening {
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
  const pressed = useSyncExternalStore(subscribe, read, () => 'resting' as const);
  const state = pressed === 'resting' && !isKept ? 'paused' : pressed;
  const readAsked = (): boolean => way !== null && pressOf(way).offer !== null;
  const isAsked = useSyncExternalStore(subscribe, readAsked, () => false);
  useFocusEffect(
    useCallback(
      () => () => {
        // Whoever leaves the page has not said yes.
        if (way !== null) dropOffer(way);
      },
      [way],
    ),
  );
  return useMemo(
    () => ({
      state,
      isAsked,
      onOpen: () => {
        if (way === null || person === null) return;
        const { state: now } = pressOf(way);
        if (now !== 'busy' && now !== 'opening') openChats(way, person, touchOf(way), true);
      },
      onNotNow: () => {
        if (way !== null) dropOffer(way);
      },
      onArrived: () => {
        if (way !== null) tell(pressOf(way), 'resting');
      },
    }),
    [isAsked, person, state, way],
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
