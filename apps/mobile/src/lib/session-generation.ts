import { useSyncExternalStore } from 'react';

// The session the app is in, as a number that moves whenever one begins, ends or is replaced, the same
// person signing in again included. What began in one session does nothing in the next: an answer (the
// API client asks here), a write that waited, a step of a longer work.

let generation = 0;
let ends = 0;
const endListeners = new Set<() => void>();
/** Who is here, and when they signed in, by which the server tells this session from a later one. */
export type SessionPerson = { id: string; signedInAt: string };

let readPerson: () => SessionPerson | null = () => null;

export function sessionGeneration(): number {
  return generation;
}

/** Only the session platform module calls it, before a session is taken over. */
export function advanceSession(): void {
  generation += 1;
}

/** The same for a session that ends, called before anything of it is cleared. */
export function endSession(): void {
  advanceSession();
  ends += 1;
  for (const listener of [...endListeners]) listener();
}

/** Calls the listener as a session ends, for what a module holds of the person in memory. */
export function onSessionEnd(listener: () => void): () => void {
  endListeners.add(listener);
  return () => {
    endListeners.delete(listener);
  };
}

function sessionEnds(): number {
  return ends;
}

/**
 * How many sessions have ended, as the key of what must not live into the next one: every screen that
 * stays mounted starts new. A visitor who signs in ends none and keeps the page.
 */
export function useSessionEnds(): number {
  return useSyncExternalStore(onSessionEnd, sessionEnds, sessionEnds);
}

/** Holds on to the session as it is now; the answer says whether it is still that one. */
export function holdSession(): () => boolean {
  const own = generation;
  return () => own === generation;
}

/** The person the server says is here, or null while nobody is or it is not known. */
export function sessionPerson(): SessionPerson | null {
  return readPerson();
}

export function sessionOwner(): string | null {
  return readPerson()?.id ?? null;
}

/** Says where the person is read from: the cached Me, which goes with the session. */
export function readSessionPersonWith(reader: () => SessionPerson | null): void {
  readPerson = reader;
}
