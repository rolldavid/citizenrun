import { storage } from '@/platform/storage';
import type { PrivateChatsNote, SaidYes } from '@/platform/storage';

// What this device notes of whose private chats it has, or had: one note for a person. It stands from
// the first time they are open for that person until they are taken away, so the word of the server
// alone never makes them ordinary chats again, and a deletion that was cut short is done at the next start.

// The session of the person is over, and the chats stay for them. An earlier version wrote a day in place
// of it, 30 days on: that day counts for nothing any more, whether it has come or not.
const STAYS = '9999-12-31T00:00:00.000Z';
/** They are being taken away, or that was cut short. */
const GOES = '1970-01-01T00:00:00.000Z';
/**
 * The first day any version could have written for chats that ran out: 30 days after there were notes.
 * An earlier one is the moment at which that version began to take them away.
 */
const FIRST_DAY = Date.parse('2027-01-29T00:00:00.000Z');
const goes = (until: string | null | undefined): boolean =>
  typeof until === 'string' && Date.parse(until) < FIRST_DAY;

const keyOf = (person: string) => `privateChats:of:${person}` as const;

function noteOf(person: string): (PrivateChatsNote & { person: string }) | null {
  return storage.privateChatsNotes().find((note) => note.person === person) ?? null;
}

/** What stays through a sign-out as well, with the chats: among it the answers that wait for their yes. */
const ofTheChats = (
  note: PrivateChatsNote | null,
): Pick<PrivateChatsNote, 'saidYes' | 'hasLooked' | 'isLeaving'> => ({
  ...(note?.isLeaving === true ? { isLeaving: true } : {}),
  ...(note?.saidYes === undefined || note.saidYes.length === 0 ? {} : { saidYes: note.saidYes }),
  ...(note?.hasLooked === true ? { hasLooked: true } : {}),
});

/** What of a note outlasts all that is written in the same session. */
const lasting = (
  note: PrivateChatsNote | null,
): Pick<PrivateChatsNote, 'isEndAsked' | 'hasWaiting' | 'saidYes' | 'hasLooked' | 'isLeaving'> => ({
  ...ofTheChats(note),
  ...(note?.isEndAsked === true ? { isEndAsked: true } : {}),
  ...(note?.hasWaiting === true ? { hasWaiting: true } : {}),
});

/** Whether a note stands for that person: private chats have begun for them on this device. */
export function isNoted(person: string): boolean {
  const note = noteOf(person);
  return note !== null && !goes(note.until);
}

/** Whose they are in the session of this device, also before the server has said who is here. */
export function notedHere(): string | null {
  return storage.privateChatsNotes().find(({ until }) => until === null)?.person ?? null;
}

/** Whether the session of that person is over and their chats stay. A sign-in alone opens them again. */
export function hasRunOut(person: string): boolean {
  return typeof noteOf(person)?.until === 'string';
}

/**
 * The end of every session of that person is asked for here. Whoever hears of it first in this browser,
 * another tab or this one after a reload, lets the chats stay. It counts until the server refuses it, or
 * until the next sign-in.
 */
export function noteEndAsked(person: string): void {
  if (storage.isSessionElsewhere() || noteOf(person)?.until !== null) return;
  storage.set(keyOf(person), { ...lasting(noteOf(person)), until: STAYS, isEndAsked: true });
}

export function isEndAsked(person: string): boolean {
  return noteOf(person)?.isEndAsked === true;
}

/** The server has refused it: the session goes on as before. */
export function noteEndRefused(person: string): void {
  const note = noteOf(person);
  if (storage.isSessionElsewhere() || note?.isEndAsked !== true) return;
  storage.set(keyOf(person), {
    until: null,
    ...ofTheChats(note),
    ...(note.hasWaiting === true ? { hasWaiting: true } : {}),
  });
}

/** They are open for this person, who is here. Those of anybody else are not any more. */
export function noteOpen(person: string): void {
  noteOnlyHere(person);
  if (storage.isSessionElsewhere()) return;
  // One that is closed while they are here is of an end that never came. What is being taken away is not
  // opened again.
  const note = noteOf(person);
  if (note === null || (note.until !== null && !goes(note.until))) {
    storage.set(keyOf(person), { until: null, ...lasting(note) });
  }
}

/**
 * Whether this device has only looked whether it can open their chats. Then what the encryption keeps for
 * that person is no chats, and nobody is asked about it.
 */
export function hasOnlyLooked(person: string): boolean {
  return noteOf(person)?.hasLooked === true;
}

/** As above: noted before anything is stored, and taken back as soon as the chats are here. */
export function noteOnlyLooked(person: string, hasLooked: boolean): void {
  const note = noteOf(person);
  if (storage.isSessionElsewhere() || note === null) return;
  if (goes(note.until) || (note.hasLooked === true) === hasLooked) return;
  const { person: _whose, hasLooked: _before, ...rest } = note;
  storage.set(keyOf(person), { ...rest, ...(hasLooked ? { hasLooked: true } : {}) });
}

/** Whether that person has taken them off this device, and the server has not taken that yet. */
export function isRemoving(person: string): boolean {
  return noteOf(person)?.isLeaving === true;
}

/** As above, as the chats say it. */
export function noteRemoving(person: string, isGoing: boolean): void {
  const note = noteOf(person);
  if (storage.isSessionElsewhere() || note === null) return;
  if (goes(note.until) || (note.isLeaving === true) === isGoing) return;
  const { person: _whose, isLeaving: _before, ...rest } = note;
  storage.set(keyOf(person), { ...rest, ...(isGoing ? { isLeaving: true } : {}) });
}

/**
 * Whether nothing has to be opened for that person in this session before they go to Chats: this device
 * is known to the server as theirs, or they have their chats on others alone.
 */
export function isSettled(person: string): boolean {
  return noteOf(person)?.isSettled === true;
}

/** As above. It counts until the session ends: the server knows a device by the session it is in. */
export function noteSettled(person: string): void {
  const note = noteOf(person);
  if (storage.isSessionElsewhere() || note?.until !== null || note.isSettled === true) return;
  storage.set(keyOf(person), { until: null, isSettled: true, ...lasting(note) });
}

/**
 * Whether a text of that person waits on this device, or an answer whose yes has not arrived. Then their
 * chats open on every page: it leaves only from here.
 */
export function hasWaiting(person: string): boolean {
  const note = noteOf(person);
  return note?.hasWaiting === true || (note?.saidYes ?? []).length > 0;
}

/** As above, of the person who is here. */
export function noteWaiting(person: string, isWaiting: boolean): void {
  const note = noteOf(person);
  if (storage.isSessionElsewhere() || note?.until !== null) return;
  if ((note.hasWaiting === true) === isWaiting) return;
  storage.set(keyOf(person), {
    until: null,
    ...ofTheChats(note),
    ...(note.isSettled === true ? { isSettled: true } : {}),
    ...(note.isEndAsked === true ? { isEndAsked: true } : {}),
    ...(isWaiting ? { hasWaiting: true } : {}),
  });
}

/** The answers of that person to somebody who asks, whose yes the server has not taken yet. */
export function yesesOf(person: string): readonly SaidYes[] {
  return noteOf(person)?.saidYes ?? [];
}

function keepYeses(person: string, change: (now: readonly SaidYes[]) => readonly SaidYes[]): void {
  const note = noteOf(person);
  if (storage.isSessionElsewhere() || note?.until !== null) return;
  const { person: _whose, saidYes = [], ...rest } = note;
  const next = change(saidYes);
  if (next.length === saidYes.length) return;
  storage.set(keyOf(person), { ...rest, ...(next.length === 0 ? {} : { saidYes: next }) });
}

/**
 * That text is an answer, and so a yes. It is noted before the text is stored, as the page may go at any
 * moment after that; one whose text never came says nothing.
 */
export function noteYes(person: string, yes: SaidYes): void {
  keepYeses(person, (now) =>
    now.some(({ message }) => message === yes.message) ? now : [...now, yes],
  );
}

/** That text was not stored, or was taken back: it answers nobody. */
export function dropAnswer(person: string, message: string): void {
  keepYeses(person, (now) => now.filter((one) => one.message !== message));
}

/** The yes in that chat was taken, or there is nothing to say it for any more. */
export function dropYes(person: string, chat: string): void {
  keepYeses(person, (now) => now.filter((one) => one.chat !== chat));
}

/** Somebody signed in: theirs are open again, and nobody else's are. */
export function noteSignedIn(person: string | null): void {
  noteOnlyHere(person);
  if (person !== null && isNoted(person)) {
    storage.set(keyOf(person), { until: null, ...ofTheChats(noteOf(person)) });
  }
}

/** Who is here now: what stands for somebody else is closed. */
export function noteOnlyHere(person: string | null): void {
  for (const note of storage.privateChatsNotes()) {
    if (note.person !== person) noteRunOut(note.person);
  }
}

/** The session of that person is over: they stay, closed, until the same person signs in. */
export function noteRunOut(person: string): void {
  const note = noteOf(person);
  if (storage.isSessionElsewhere() || note?.until !== null) return;
  storage.set(keyOf(person), { until: STAYS, ...ofTheChats(note) });
}

/** This device holds chats of that person and knows nothing of them: they stay, closed. */
export function noteFound(person: string): void {
  if (noteOf(person) === null) storage.set(keyOf(person), { until: STAYS });
}

/**
 * They are to go now. Whoever takes them away calls the answer once nothing is left, or with `true` where
 * they stay. `isClosed`: the session was closed from elsewhere, and it is not known yet which of the two.
 */
export function noteLeaving(person: string, isClosed = false): (stays?: boolean) => void {
  const note = noteOf(person);
  if (note !== null) {
    storage.set(keyOf(person), {
      until: GOES,
      ...(isClosed ? { isClosed: true, ...ofTheChats(note) } : {}),
    });
  }
  return (stays = false) => {
    const now = noteOf(person);
    // The same person may have begun anew meanwhile.
    if (!goes(now?.until)) return;
    if (stays) storage.set(keyOf(person), { until: STAYS, ...ofTheChats(now) });
    else storage.remove(keyOf(person));
  };
}

/** Whether what is to go goes only where somebody could open it without the server. */
export function isClosedElsewhere(person: string): boolean {
  return noteOf(person)?.isClosed === true;
}

/** Whose are to go: a deletion was cut short. */
export function notedToGo(): string[] {
  return storage.privateChatsNotes().flatMap(({ person, until }) => (goes(until) ? [person] : []));
}

/** A device that holds none of the chats has nothing to take away but the notes. */
export function noteGone(): void {
  for (const { person } of storage.privateChatsNotes()) storage.remove(keyOf(person));
}
