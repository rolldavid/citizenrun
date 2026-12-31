import type { Me } from '@citizenrun/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { notedHere } from '@/lib/private-chats-note';
import {
  followPrivateStanding,
  heldPrivately,
  privateChatsNow,
  privateStandingOf,
  showPrivateChats,
} from '@/lib/protected-chats';
import { chatsMark } from '@/lib/realtime/chats-mark';
import { advanceSession, endSession } from '@/lib/session-generation';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { storage } from '@/platform/storage';
import { linksFake } from '@/test/platform/links';

const ADA = '01890000-0000-7000-8000-0000000071a1';
const X = '01890000-0000-7000-8000-0000000071a2';
const RELOADED = { op: 'reloadOnce', reason: 'person_changed' };

/** Me as the server says it. Without a word of private chats, unless they are open. */
function me(id: string, isOpen = false): Me {
  const said = fixtureMe();
  const protectedChats = { enabled: isOpen, message: null };
  return { ...said, id, flags: { ...said.flags, protectedChats } };
}
/** What the app does with each Me: how they stand, and what the device notes of it. */
function hears(said: Me): string {
  const standing = privateStandingOf(said);
  followPrivateStanding(said);
  return standing;
}
const untilOf = (id: string): string | null | undefined =>
  storage.privateChatsNotes().find(({ person }) => person === id)?.until;

beforeEach(() => {
  linksFake.reset();
  endSession();
});
afterEach(() => {
  for (const { person } of storage.privateChatsNotes()) storage.remove(`privateChats:of:${person}`);
});

it('pauses them and starts the page over when Me names somebody who did not sign in', () => {
  advanceSession(ADA);
  expect(hears(me(ADA, true))).toBe('open');
  expect(hears(me(X))).toBe('paused');
  expect(hears(me(X, true))).toBe('paused');
  expect(linksFake.calls).toContainEqual(RELOADED);
  // The answer takes nothing from the one who is here.
  expect(notedHere()).toBe(ADA);
  expect(untilOf(ADA)).toBeNull();
  expect(untilOf(X)).toBeUndefined();
  expect(hears(me(ADA, true))).toBe('open');
});

it('stays at paused where the page that started over hears the same again', () => {
  storage.set(`privateChats:of:${ADA}`, { until: null });
  expect(hears(me(X))).toBe('paused');
  expect(untilOf(ADA)).toBeNull();
});

it('knows a person without private chats too, and takes nobody else for them', () => {
  expect(hears(me(ADA))).toBe('none');
  expect(hears(me(X))).toBe('paused');
  expect(hears(me(ADA))).toBe('none');
  expect(storage.privateChatsNotes()).toEqual([]);
});

it('takes another person after a sign-in', () => {
  expect(hears(me(ADA))).toBe('none');
  advanceSession(X);
  expect(hears(me(X))).toBe('none');
  expect(hears(me(ADA))).toBe('paused');
  expect(linksFake.calls).toEqual([RELOADED]);
});

it('notes nobody by the word of the server alone, so the next one it names goes on', () => {
  expect(hears(me(X, true))).toBe('open');
  expect(storage.privateChatsNotes()).toEqual([]);
  // The page is loaded again, and the server is honest.
  endSession();
  expect(hears(me(ADA, true))).toBe('open');
});

it('holds nothing of a session in the next one', () => {
  const atStart = structuredClone(heldPrivately());
  const forget = vi.spyOn(chatsMark, 'forget');
  const held = heldPrivately();
  showPrivateChats({ status: 'opening' });
  held.stop = vi.fn();
  held.isAhead = true;
  held.wasPaused = true;
  held.drafts.set('a-chat', 'not sent');
  held.meant.set('a-conversation', ADA);
  // Each of its values was changed: one that is added has to be named here.
  for (const name of Object.keys(atStart) as (keyof typeof atStart)[]) {
    expect(held[name], name).not.toEqual(atStart[name]);
  }
  endSession();
  expect(heldPrivately()).toEqual(atStart);
  expect(heldPrivately()).not.toBe(held);
  expect(privateChatsNow().status).toBe('closed');
  expect(forget).toHaveBeenCalled();
});
