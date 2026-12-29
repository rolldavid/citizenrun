// The session the app is in, as a number that moves whenever one begins, ends or is replaced, the same
// person signing in again included. What began in one session does nothing in the next: an answer (the
// API client asks here), a write that waited, a step of a longer work.

let generation = 0;
/** Who is here, and when they signed in, by which the server tells this session from a later one. */
export type SessionPerson = { id: string; signedInAt: string };

let readPerson: () => SessionPerson | null = () => null;

export function sessionGeneration(): number {
  return generation;
}

/** Only the session platform module calls it, before anything is cleared or taken over. */
export function advanceSession(): void {
  generation += 1;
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
