// D-1088: the ZIP code a visitor typed. Memory only: a reload empties it, and it never goes into a
// URL, a query key, device storage, a log or an event.
import { zipOf } from '@citizenrun/shared';
import { useSyncExternalStore } from 'react';

let zip: string | null = null;
const listeners = new Set<() => void>();

/** The visitor's ZIP code now, outside a component. */
export function visitorZip(): string | null {
  return zip;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function change(next: string | null): void {
  if (next === zip) {
    return;
  }
  zip = next;
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Keeps the ZIP code of a typed text; a text that is not one changes nothing and answers false. */
export function setVisitorZip(text: string): boolean {
  const next = zipOf(text);
  if (next === null) {
    return false;
  }
  change(next);
  return true;
}

export function clearVisitorZip(): void {
  change(null);
}

/** The visitor's ZIP code, or null when none was typed. */
export function useVisitorZip(): string | null {
  return useSyncExternalStore(subscribe, visitorZip, visitorZip);
}
