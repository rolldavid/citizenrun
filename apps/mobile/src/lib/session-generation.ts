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

/** Whose this session is: who signed in, or else the first one the server named in it. */
let named: string | null = null;
let isSignedIn = false;

export function sessionGeneration(): number {
  return generation;
}

/** Only the session platform module calls it, before a session is taken over. */
export function advanceSession(person: string | null = null): void {
  generation += 1;
  named = person;
  isSignedIn = person !== null;
}

/** The app starts in the session of somebody whose sign-in this device has kept. */
export function resumeSession(person: string | null): void {
  if (person === null) return;
  named = person;
  isSignedIn = true;
}

/** The server names who is here. The first one stands until somebody signs in. */
export function nameSession(person: string): void {
  named ??= person;
}

/** Whose this session is, whatever the server says later; null while nobody was named in it. */
export function namedPerson(): string | null {
  return named;
}

/** Whether that person signed in to this session, and is not only who the server names. */
export function hasSignedIn(person: string): boolean {
  return isSignedIn && named === person;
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
