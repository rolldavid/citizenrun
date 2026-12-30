import { useSyncExternalStore } from 'react';

// The app asks a person for one thing in a visit: to share a seat, or to get the app. A visit is one
// page load; whoever asks first notes it here, and nobody else asks.

let asked = false;
const listeners = new Set<() => void>();

function change(next: boolean): void {
  if (asked === next) return;
  asked = next;
  for (const listener of [...listeners]) listener();
}

export function hasAsked(): boolean {
  return asked;
}

export function noteAsked(): void {
  change(true);
}

export function subscribeAsked(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useHasAsked(): boolean {
  return useSyncExternalStore(subscribeAsked, hasAsked, () => false);
}

/** Test seam: a new visit. */
export function resetAsked(): void {
  change(false);
}
