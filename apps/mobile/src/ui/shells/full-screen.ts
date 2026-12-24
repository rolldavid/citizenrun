import { useEffect, useId, useSyncExternalStore } from 'react';

/** The screens that ask for the whole of a phone's window now, by id. */
const askers = new Set<string>();
const subscribers = new Set<() => void>();

function notify(): void {
  for (const subscriber of [...subscribers]) subscriber();
}

function subscribe(subscriber: () => void): () => void {
  subscribers.add(subscriber);
  return () => {
    subscribers.delete(subscriber);
  };
}

function isFullScreen(): boolean {
  return askers.size > 0;
}

/** While `on`, a tab's screen has the room of the tab bar too: something is being made on it. */
export function useAskFullScreen(on: boolean): void {
  const id = useId();
  useEffect(() => {
    if (!on) return undefined;
    askers.add(id);
    notify();
    return () => {
      askers.delete(id);
      notify();
    };
  }, [id, on]);
}

/** True while a screen has asked for the room of the tab bar. */
export function useFullScreen(): boolean {
  return useSyncExternalStore(subscribe, isFullScreen, isFullScreen);
}
