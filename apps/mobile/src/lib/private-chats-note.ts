import { storage } from '@/platform/storage';

// What this device notes of whose private chats it has, or had: one note for a person. It stands from
// the first time they are open for that person until they are taken away, so the word of the server
// alone never makes them ordinary chats again, and a deletion that was cut short is done at the next start.

const DAY_MS = 86_400_000;
/** After a session has only run out they stay this long, for the same person. */
const KEPT_DAYS = 30;

const keyOf = (person: string) => `privateChats:of:${person}` as const;
const inDays = (days: number): string => new Date(Date.now() + days * DAY_MS).toISOString();

const isPast = (until: string): boolean => Date.parse(until) <= Date.now();

function noteOf(person: string): { until: string | null } | null {
  return storage.privateChatsNotes().find((note) => note.person === person) ?? null;
}

/** Whether a note stands for that person: private chats have begun for them on this device. */
export function isNoted(person: string): boolean {
  const note = noteOf(person);
  return note !== null && (note.until === null || !isPast(note.until));
}

/** Whose they are in the session of this device, also before the server has said who is here. */
export function notedHere(): string | null {
  return storage.privateChatsNotes().find(({ until }) => until === null)?.person ?? null;
}

/** Whether the session of that person ended without anybody ending it. A sign-in alone opens them again. */
export function hasRunOut(person: string): boolean {
  return typeof noteOf(person)?.until === 'string';
}

/** They are open for this person, who is here. Those of anybody else are not any more. */
export function noteOpen(person: string): void {
  noteOnlyHere(person);
  if (!storage.isSessionElsewhere() && noteOf(person) === null) {
    storage.set(keyOf(person), { until: null });
  }
}

/** Somebody signed in: theirs are open again, unless their days are over, and nobody else's are. */
export function noteSignedIn(person: string | null): void {
  noteOnlyHere(person);
  if (person !== null && isNoted(person)) storage.set(keyOf(person), { until: null });
}

/** Who is here now: what stands for somebody else has only run out. */
export function noteOnlyHere(person: string | null): void {
  for (const note of storage.privateChatsNotes()) {
    if (note.person !== person) noteRunOut(note.person);
  }
}

/** The session of that person is over, and nobody ended it: they stay for its days. */
export function noteRunOut(person: string): void {
  if (storage.isSessionElsewhere() || noteOf(person)?.until !== null) return;
  storage.set(keyOf(person), { until: inDays(KEPT_DAYS) });
}

/** This device holds chats of that person and knows nothing of them: they stay for its days. */
export function noteFound(person: string): void {
  if (noteOf(person) === null) storage.set(keyOf(person), { until: inDays(KEPT_DAYS) });
}

/** They are to go now. Whoever takes them away calls the answer once nothing is left. */
export function noteLeaving(person: string): () => void {
  if (noteOf(person) !== null) storage.set(keyOf(person), { until: inDays(0) });
  return () => {
    // The same person may have begun anew meanwhile.
    const until = noteOf(person)?.until;
    if (typeof until === 'string' && isPast(until)) storage.remove(keyOf(person));
  };
}

/** Whose are to go: the days are over, or a deletion was cut short. */
export function notedToGo(): string[] {
  return storage
    .privateChatsNotes()
    .flatMap(({ person, until }) => (until !== null && isPast(until) ? [person] : []));
}

/** A device that holds none of the chats has nothing to take away but the notes. */
export function noteGone(): void {
  for (const { person } of storage.privateChatsNotes()) storage.remove(keyOf(person));
}
