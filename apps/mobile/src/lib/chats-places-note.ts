import { useSyncExternalStore } from 'react';

import { storage } from '@/platform/storage';
import type { PlacesNote } from '@/platform/storage';

// What this device keeps of the questions about the other places of somebody's private chats: for which
// return to their chats they have said which ones are theirs, up to when they were told of new ones, and that
// they have read that something is missing, and when a passkey opened them here. Whether there is something to ask is for the chats to say.

export type { PlacesNote } from '@/platform/storage';

export function placesNoteOf(person: string): Omit<PlacesNote, 'person'> {
  const held = storage.get('privateChats.places');
  if (held?.person !== person) return {};
  const { answeredFor, toldUntil, knowsMissing, backAt } = held;
  return {
    ...(answeredFor === undefined ? {} : { answeredFor }),
    ...(toldUntil === undefined ? {} : { toldUntil }),
    ...(knowsMissing === undefined ? {} : { knowsMissing }),
    ...(backAt === undefined ? {} : { backAt }),
  };
}

let writes = 0;
const listeners = new Set<() => void>();
const onWrite = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

function write(person: string, note: Omit<PlacesNote, 'person'>): void {
  storage.set('privateChats.places', { person, ...note });
  writes += 1;
  for (const listener of listeners) listener();
}

/** Changes with each note that is written here. */
export function usePlacesWrites(): number {
  return useSyncExternalStore(
    onWrite,
    () => writes,
    () => writes,
  );
}

/** A passkey has just opened the chats here: what they lacked before says nothing of these. */
export function noteChatsBack(person: string): void {
  const { knowsMissing: _, ...note } = placesNoteOf(person);
  write(person, { ...note, backAt: new Date().toISOString() });
}

/** They were asked after the return that counts up to then, or there is nothing to ask. */
export function notePlacesAsked(person: string, answeredFor: string): void {
  write(person, { ...placesNoteOf(person), answeredFor });
}

/** They know of every place that was added up to then. */
export function notePlacesTold(person: string, toldUntil: string): void {
  const note = placesNoteOf(person);
  if (note.toldUntil !== undefined && note.toldUntil >= toldUntil) return;
  write(person, { ...note, toldUntil });
}

export function noteMissingKnown(person: string): void {
  write(person, { ...placesNoteOf(person), knowsMissing: true });
}
