import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { hasWaiting, noteOpen } from '@/lib/private-chats-note';
import { FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { queryClientFake } from '@/test/platform/query-client';
import { storageFake } from '@/test/platform/storage';
import { privateChat, privateChats } from '@/test/private-chats';

import { tryWaiting } from './try-waiting';

const HALF_MINUTE_MS = 30_000;
const waitingFor = (chat: string, state: 'waiting' | 'sent' = 'waiting') =>
  privateChat({
    chat,
    other: `${chat}-person`,
    last: {
      message: `${chat}-text`,
      from: FIXTURE_USER_ID,
      isOwn: true,
      time: 1_795_000_000,
      content: { t: 'text', body: 'Hello', files: [] },
      state,
    },
  });
const passed = (halfMinutes: number): Promise<unknown> =>
  vi.advanceTimersByTimeAsync(halfMinutes * HALF_MINUTE_MS);

beforeEach(() => {
  vi.useFakeTimers();
  storageFake.reset();
  noteOpen(FIXTURE_USER_ID);
});
afterEach(() => {
  vi.useRealTimers();
  queryClientFake.setOnline(true);
  queryClientFake.setFocused(true);
});

it('looks for each person a text waits for, and never tries all that this device has to do', async () => {
  const open = privateChats(FIXTURE_USER_ID, {
    chats: [waitingFor('one'), waitingFor('two'), waitingFor('three', 'sent')],
  });
  const { inFront, sync } = open.chats;
  const clock = tryWaiting(FIXTURE_USER_ID, open.chats);
  clock.look();
  await passed(2);
  expect(inFront.mock.calls.map(([{ chat }]) => chat.chat)).toEqual(['one', 'two', 'one', 'two']);
  expect(sync).not.toHaveBeenCalled();
  // News of the chats do not put the next look off.
  inFront.mockClear();
  await passed(0.5);
  clock.look();
  await passed(0.5);
  expect(inFront).toHaveBeenCalledTimes(2);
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

it('rests while the app is not in front or has no connection, and once nothing waits', async () => {
  const open = privateChats(FIXTURE_USER_ID, { chats: [waitingFor('one')] });
  const { inFront } = open.chats;
  const clock = tryWaiting(FIXTURE_USER_ID, open.chats);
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
