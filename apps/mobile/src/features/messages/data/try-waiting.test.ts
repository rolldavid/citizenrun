import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { trackCurrentPath } from '@/lib/current-path';
import { hasWaiting, noteOpen, noteYes, yesesOf } from '@/lib/private-chats-note';
import { FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { queryClientFake } from '@/test/platform/query-client';
import { storageFake } from '@/test/platform/storage';
import { privateChat, privateChats, privatePerson } from '@/test/private-chats';

import { tryWaiting } from './try-waiting';

const HALF_MINUTE_MS = 30_000;
const waitingFor = (chat: string, state: 'waiting' | 'sent' = 'waiting', later = 0) =>
  privateChat({
    chat,
    conversation: `${chat}-page`,
    other: `${chat}-person`,
    last: {
      message: `${chat}-text`,
      from: FIXTURE_USER_ID,
      isOwn: true,
      time: 1_795_000_000 + later,
      content: { t: 'text', body: 'Hello', files: [] },
      state,
    },
  });
const passed = (halfMinutes: number): Promise<unknown> =>
  vi.advanceTimersByTimeAsync(halfMinutes * HALF_MINUTE_MS);

const onAccepted = vi.fn();

beforeEach(() => {
  onAccepted.mockClear();
  vi.useFakeTimers();
  storageFake.reset();
  noteOpen(FIXTURE_USER_ID);
});
afterEach(() => {
  vi.useRealTimers();
  trackCurrentPath('/');
  queryClientFake.setOnline(true);
  queryClientFake.setFocused(true);
});

it('looks for each person a text waits for, and never tries all that this device has to do', async () => {
  const open = privateChats(FIXTURE_USER_ID, {
    chats: [waitingFor('one'), waitingFor('two'), waitingFor('three', 'sent')],
  });
  const { inFront, sync } = open.chats;
  const clock = tryWaiting(FIXTURE_USER_ID, open.chats, onAccepted);
  clock.look();
  await passed(4);
  expect(inFront.mock.calls.map(([{ chat }]) => chat.chat)).toEqual(['one', 'two', 'one', 'two']);
  expect(sync).not.toHaveBeenCalled();
  // News of the chats do not put the next look off.
  inFront.mockClear();
  await passed(0.5);
  clock.look();
  await passed(0.5);
  expect(inFront).toHaveBeenCalledOnce();
  open.now.chats = [waitingFor('two')];
  clock.look();
  inFront.mockClear();
  await passed(1);
  expect(inFront).toHaveBeenCalledOnce();
  clock.stop();
  await passed(3);
  expect(inFront).toHaveBeenCalledOnce();
  expect(hasWaiting(FIXTURE_USER_ID)).toBe(true);
});

it('asks for the chat that is open each time, and for one of the others in turn, the newest first', async () => {
  const open = privateChats(FIXTURE_USER_ID, {
    chats: [waitingFor('old'), waitingFor('here', 'waiting', 1), waitingFor('new', 'waiting', 2)],
  });
  const { inFront } = open.chats;
  const asked = (): string[] => inFront.mock.calls.map(([{ chat }]) => chat.chat);
  const clock = tryWaiting(FIXTURE_USER_ID, open.chats, onAccepted);
  clock.look();
  for (const page of ['/chats/dm/here-page', '/chats/dm/to-here-person']) {
    trackCurrentPath(page);
    inFront.mockClear();
    await passed(1);
    expect(asked()).toEqual(['here', 'new']);
    await passed(1);
    expect(asked().slice(2)).toEqual(['here', 'old']);
  }
  // Alone, the open one is asked for once each time.
  open.now.chats = [waitingFor('here')];
  clock.look();
  inFront.mockClear();
  await passed(2);
  expect(asked()).toEqual(['here', 'here']);
  clock.stop();
});

it('rests while the app is not in front or has no connection, and once nothing waits', async () => {
  const open = privateChats(FIXTURE_USER_ID, { chats: [waitingFor('one')] });
  const { inFront } = open.chats;
  const clock = tryWaiting(FIXTURE_USER_ID, open.chats, onAccepted);
  clock.look();
  await passed(0);
  queryClientFake.setFocused(false);
  await passed(2);
  queryClientFake.setFocused(true);
  queryClientFake.setOnline(false);
  await passed(2);
  expect(inFront).not.toHaveBeenCalled();
  queryClientFake.setOnline(true);
  await passed(1);
  expect(inFront).toHaveBeenCalledOnce();
  open.now.chats = [waitingFor('one', 'sent')];
  clock.look();
  await passed(3);
  expect(inFront).toHaveBeenCalledOnce();
  expect(hasWaiting(FIXTURE_USER_ID)).toBe(false);
});

it('says a yes again that did not arrive, for the noted text in the noted chat alone', async () => {
  const asks = (chat: string) => ({ ...waitingFor(chat), isRequest: true });
  // Nobody pressed anything in `moved`: its text came there by itself, or the note is of another one.
  noteYes(FIXTURE_USER_ID, { chat: 'answered', message: 'answered-text' });
  noteYes(FIXTURE_USER_ID, { chat: 'moved', message: 'one-before' });
  const open = privateChats(FIXTURE_USER_ID, {
    chats: [asks('answered'), asks('moved'), asks('never')],
  });
  const { accept } = open.chats;
  accept.mockRejectedValueOnce(new Error('offline'));
  const clock = tryWaiting(FIXTURE_USER_ID, open.chats, onAccepted);
  clock.look();
  // An earlier visit left it over: it does not wait for the clock.
  await passed(0);
  expect(accept).toHaveBeenCalledOnce();
  expect(onAccepted).not.toHaveBeenCalled();
  await passed(1);
  expect(accept.mock.calls.map(([{ chat }]) => chat.chat)).toEqual(['answered', 'answered']);
  expect(onAccepted).toHaveBeenCalledOnce();
  expect(yesesOf(FIXTURE_USER_ID).map(({ chat }) => chat)).toEqual(['moved']);
  await passed(2);
  expect(accept).toHaveBeenCalledTimes(2);
  clock.stop();
});

it('says no yes by itself to keys that are newer than the press', async () => {
  noteYes(FIXTURE_USER_ID, { chat: 'same', message: 'same-text', keysSince: 5 });
  noteYes(FIXTURE_USER_ID, { chat: 'newer', message: 'newer-text', keysSince: 5 });
  noteYes(FIXTURE_USER_ID, { chat: 'first', message: 'first-text' });
  const open = privateChats(FIXTURE_USER_ID, {
    chats: ['same', 'newer', 'first'].map((chat) => ({ ...waitingFor(chat), isRequest: true })),
    people: [
      privatePerson('same-person', { changedAt: 5 }),
      privatePerson('newer-person', { changedAt: 6 }),
      privatePerson('first-person', { changedAt: 6 }),
    ],
  });
  const clock = tryWaiting(FIXTURE_USER_ID, open.chats, onAccepted);
  clock.look();
  await passed(3);
  expect(open.chats.accept.mock.calls.map(([{ chat }]) => chat.chat)).toEqual(['same']);
  // From here on it is a chat that asks: the bar over it waits for a press.
  expect(yesesOf(FIXTURE_USER_ID)).toEqual([]);
  clock.stop();
});

it('keeps a yes whose text was only just stored, or is being stored, and says it', async () => {
  // The client has not tried the text yet: it does not say that it waits.
  const { last, ...chat } = waitingFor('answered');
  const isNew = { ...chat, last: last && { ...last, state: 'not_sent' as const }, isRequest: true };
  const theirs = last && { ...last, message: 'theirs', isOwn: false, state: null };
  noteYes(FIXTURE_USER_ID, { chat: 'answered', message: 'never-stored' });
  const open = privateChats(FIXTURE_USER_ID, { chats: [{ ...isNew, last: theirs }] });
  const clock = tryWaiting(FIXTURE_USER_ID, open.chats, onAccepted);
  // Pressed while this page has them open: noted first, and stored a moment later.
  noteYes(FIXTURE_USER_ID, { chat: 'answered', message: 'answered-text' });
  clock.look();
  await passed(0);
  expect(yesesOf(FIXTURE_USER_ID).map(({ message }) => message)).toEqual(['answered-text']);
  expect(open.chats.accept).not.toHaveBeenCalled();
  open.now.chats = [isNew];
  clock.look();
  await passed(0);
  expect(yesesOf(FIXTURE_USER_ID)).toHaveLength(1);
  clock.stop();
  // The page goes, and the next one finds it as it was left.
  const next = tryWaiting(FIXTURE_USER_ID, open.chats, onAccepted);
  next.look();
  await passed(0);
  expect(open.chats.accept).toHaveBeenCalledOnce();
  expect(yesesOf(FIXTURE_USER_ID)).toEqual([]);
  next.stop();
});

it('forgets a yes once the person is blocked, the chat is gone or the text was taken back', async () => {
  const noted = ['blocked', 'dropped', 'known'];
  for (const chat of noted) noteYes(FIXTURE_USER_ID, { chat, message: `${chat}-text` });
  const open = privateChats(FIXTURE_USER_ID, {
    chats: [{ ...waitingFor('dropped', 'sent'), isRequest: true }, waitingFor('known')],
  });
  const clock = tryWaiting(FIXTURE_USER_ID, open.chats, onAccepted);
  clock.look();
  await passed(2);
  expect(open.chats.accept).not.toHaveBeenCalled();
  expect(yesesOf(FIXTURE_USER_ID)).toEqual([]);
  clock.stop();
});
