import { useSyncExternalStore } from 'react';

// Somebody opened the address of the page where a post was made, which is gone (D-1175). They stand
// on Explore by the time it can be said, so the word waits here until the shell has said it. Memory only.
let waiting = false;
const listeners = new Set<() => void>();

function set(next: boolean): void {
  if (waiting === next) return;
  waiting = next;
  for (const listener of [...listeners]) listener();
}

export function noteRetiredPage(): void {
  set(true);
}

/** It has been said. */
export function clearRetiredPage(): void {
  set(false);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useRetiredPage(): boolean {
  const read = (): boolean => waiting;
  return useSyncExternalStore(subscribe, read, read);
}
