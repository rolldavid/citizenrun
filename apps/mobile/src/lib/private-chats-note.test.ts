import { beforeEach, expect, it } from 'vitest';

import { storage } from '@/platform/storage';
import { storageFake } from '@/test/platform/storage';

import {
  dropAnswer,
  dropYes,
  hasOnlyLooked,
  hasWaiting,
  isEndAsked,
  isSettled,
  noteEndAsked,
  noteOnlyHere,
  isRemoving,
  noteOnlyLooked,
  noteOpen,
  noteRemoving,
  noteRunOut,
  noteSettled,
  noteSignedIn,
  noteWaiting,
  noteYes,
  yesesOf,
} from './private-chats-note';

const ADA = '01890000-0000-7000-8000-000000004101';
const BEN = '01890000-0000-7000-8000-000000004102';

beforeEach(() => {
  storageFake.reset();
});

it('knows through every session that this device has only looked, until the chats are here', () => {
  // Without a note nothing has begun for them.
  noteOnlyLooked(ADA, true);
  expect(hasOnlyLooked(ADA)).toBe(false);
  noteOpen(ADA);
  noteOnlyLooked(ADA, true);
  noteSettled(ADA);
  noteWaiting(ADA, true);
  noteRunOut(ADA);
  noteSignedIn(ADA);
  expect(hasOnlyLooked(ADA)).toBe(true);
  noteOnlyLooked(ADA, false);
  expect(hasOnlyLooked(ADA)).toBe(false);
  expect(storage.privateChatsNotes()).toEqual([{ person: ADA, until: null }]);
});

it('knows through everything else that is noted that they were taken off here', () => {
  noteRemoving(ADA, true);
  expect(isRemoving(ADA)).toBe(false);
  noteOpen(ADA);
  noteRemoving(ADA, true);
  noteSettled(ADA);
  noteWaiting(ADA, true);
  noteRunOut(ADA);
  expect(isRemoving(ADA)).toBe(true);
  noteRemoving(ADA, false);
  expect(isRemoving(ADA)).toBe(false);
});

it('is settled for one session: the next sign-in looks again', () => {
  // Without a note nothing has begun for them.
  noteSettled(ADA);
  expect(isSettled(ADA)).toBe(false);
  noteOpen(ADA);
  noteSettled(ADA);
  expect(isSettled(ADA)).toBe(true);
  // What Me says again changes nothing.
  noteOpen(ADA);
  noteOnlyHere(ADA);
  expect(isSettled(ADA)).toBe(true);

  noteRunOut(ADA);
  expect(isSettled(ADA)).toBe(false);
  noteSettled(ADA);
  expect(isSettled(ADA)).toBe(false);
  noteSignedIn(ADA);
  expect(isSettled(ADA)).toBe(false);
  expect(storage.privateChatsNotes()).toEqual([{ person: ADA, until: null }]);
});

it('keeps in mind what waits, whatever else is noted, until it is gone or the session is', () => {
  noteWaiting(ADA, true);
  expect(hasWaiting(ADA)).toBe(false);
  noteOpen(ADA);
  noteWaiting(ADA, true);
  noteSettled(ADA);
  noteEndAsked(ADA);
  noteOpen(ADA);
  expect([hasWaiting(ADA), isEndAsked(ADA)]).toEqual([true, true]);
  noteWaiting(ADA, false);
  expect([hasWaiting(ADA), isEndAsked(ADA)]).toEqual([false, true]);
  noteWaiting(ADA, true);
  noteSignedIn(ADA);
  expect(storage.privateChatsNotes()).toEqual([{ person: ADA, until: null }]);
});

it('is of one person, and somebody else ends it', () => {
  noteOpen(ADA);
  noteSettled(ADA);
  expect(isSettled(BEN)).toBe(false);
  noteSignedIn(BEN);
  expect(isSettled(ADA)).toBe(false);
});

it('keeps the answers that wait for their yes, also through a sign-out, until it is said', () => {
  const [one, two] = [
    { chat: 'chat-one', message: 'text-one' },
    { chat: 'chat-two', message: 'text-two' },
  ];
  noteYes(ADA, one);
  expect(yesesOf(ADA)).toEqual([]);
  noteOpen(ADA);
  noteYes(ADA, one);
  noteYes(ADA, two);
  noteWaiting(ADA, true);
  noteSettled(ADA);
  noteOpen(ADA);
  expect(yesesOf(ADA)).toEqual([one, two]);
  expect([hasWaiting(ADA), isSettled(ADA)]).toEqual([true, true]);
  noteRunOut(ADA);
  // Nobody says anything for somebody who is not here.
  dropYes(ADA, one.chat);
  expect(yesesOf(ADA)).toEqual([one, two]);
  noteSignedIn(ADA);
  dropYes(ADA, one.chat);
  expect(yesesOf(ADA)).toEqual([two]);
  expect(yesesOf(BEN)).toEqual([]);
  // It opens the chats on every page, also where the text has not said yet that it waits.
  expect(hasWaiting(ADA)).toBe(true);
  noteYes(ADA, two);
  expect(yesesOf(ADA)).toEqual([two]);
  dropAnswer(ADA, one.message);
  expect(yesesOf(ADA)).toEqual([two]);
  dropAnswer(ADA, two.message);
  expect(hasWaiting(ADA)).toBe(false);
  expect(storage.privateChatsNotes()).toEqual([{ person: ADA, until: null }]);
});
