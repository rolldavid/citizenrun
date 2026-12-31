import { beforeEach, expect, it } from 'vitest';

import { storage } from '@/platform/storage';
import { storageFake } from '@/test/platform/storage';

import {
  isSettled,
  noteOnlyHere,
  noteOpen,
  noteRunOut,
  noteSettled,
  noteSignedIn,
} from './private-chats-note';

const ADA = '01890000-0000-7000-8000-000000004101';
const BEN = '01890000-0000-7000-8000-000000004102';

beforeEach(() => {
  storageFake.reset();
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

it('is of one person, and somebody else ends it', () => {
  noteOpen(ADA);
  noteSettled(ADA);
  expect(isSettled(BEN)).toBe(false);
  noteSignedIn(BEN);
  expect(isSettled(ADA)).toBe(false);
});
