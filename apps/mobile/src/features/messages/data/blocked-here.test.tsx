import { AskedError, chatsThrough, oneOfMany } from '@citizenrun/messaging/protected/client';
import { newId } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useBlockFlow, useUnblockUser } from '@/features/safety';
import { writeMeToCache } from '@/features/system';
import { privateChatsNow, showPrivateChats } from '@/lib/protected-chats';
import type { ChatOnScreen, OpenChats } from '@/lib/protected-chats';
import { endSession, readSessionPersonWith } from '@/lib/session-generation';
import { fixtureMe, FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { privateCoreFake } from '@/test/platform/private-core';
import { renderHookWithClient } from '@/test/render-hook';

import { openPrivateChats } from './open-private-chats';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

// Blocking and unblocking outside of a chat, with the real client of the private chats beside it.

const DANA = '01890000-0000-7000-8000-0000000067a2';
const BLOCK = `/v1/users/${DANA}/block`;
const REPORT = '/v1/protected-reports';
const DONE: StubReply = { kind: 'empty', status: 204 };

let stub: ApiStub;
/** Whom the server has as blocked. */
let blocked: Set<string>;
/** What the next answers to a block and to a question for the list are, before the usual ones. */
let blockAnswers: StubReply[];
let unblockAnswers: StubReply[];
let listAnswers: StubReply[];
let reportAnswers: StubReply[];
/** What a second tab of this browser shares with this one. */
let browser: ReturnType<typeof privateCoreFake.asTab>;

const listOf = (people: Iterable<string>): StubReply =>
  json(200, {
    items: [...people].map((id) => ({ user: { id }, blockedAt: '2026-11-16T12:00:00.000Z' })),
    nextCursor: null,
  });
const askedFor = (method: string): number =>
  stub.requests.filter((one) => one.method === method && one.path === BLOCK).length;

beforeEach(async () => {
  privateCoreFake.reset();
  privateCoreFake.keep(FIXTURE_USER_ID);
  browser = privateCoreFake.asTab();
  [blocked, blockAnswers, unblockAnswers, listAnswers] = [new Set(), [], [], []];
  reportAnswers = [];
  stub = installApiStub([
    {
      method: 'POST',
      path: BLOCK,
      reply: () => {
        const other = blockAnswers.shift();
        if (other !== undefined) return other;
        blocked.add(DANA);
        return DONE;
      },
    },
    {
      method: 'DELETE',
      path: BLOCK,
      reply: () => {
        blocked.delete(DANA);
        return unblockAnswers.shift() ?? DONE;
      },
    },
    {
      method: 'POST',
      path: REPORT,
      reply: () => reportAnswers.shift() ?? { kind: 'network_error' },
    },
    { method: 'GET', path: '/v1/me/blocks', reply: () => listAnswers.shift() ?? listOf(blocked) },
  ]);
  configureTestApiClient();
  writeMeToCache(queryClient.get(), fixtureMe());
  readSessionPersonWith(() => ({ id: FIXTURE_USER_ID, signedInAt: '2026-11-16T12:00:00.000Z' }));
  showPrivateChats({ status: 'closed' });
  openPrivateChats(FIXTURE_USER_ID);
  await vi.waitFor(() => {
    expect(privateChatsNow().status).toBe('open');
    // The list that is read as they open is no part of what a test then does.
    expect(stub.requests.some(({ path }) => path === '/v1/me/blocks')).toBe(true);
  });
  await settled();
});
afterEach(() => {
  act(() => {
    endSession();
  });
  readSessionPersonWith(() => null);
  vi.unstubAllGlobals();
});

/** An answer that comes when the test says so. */
function late(reply: StubReply): { held: StubReply; come: () => void } {
  let come = (): void => undefined;
  const ready = new Promise<void>((resolve) => {
    come = resolve;
  });
  return {
    held: { kind: 'held', ready, reply },
    come: () => {
      come();
    },
  };
}
async function settled(): Promise<void> {
  for (let round = 0; round < 20; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}
function opened(): OpenChats {
  const now = privateChatsNow();
  if (now.status !== 'open') throw new Error('they are not open');
  return now.open;
}
/** The chat with Dana as somebody reads it, with one own text. */
async function chatting(): Promise<{ isShown: () => Promise<boolean> }> {
  const { chats } = opened();
  const chat: ChatOnScreen = await chats.chatWith({ person: DANA });
  const content = { t: 'text', body: 'Hello', files: [] } as const;
  await chats.send({ chat, message: newId(), content, replyTo: null });
  return {
    isShown: async () => {
      const [thread, list] = [
        await chats.thread({ chat, before: null, limit: 10 }),
        await chats.list(null),
      ];
      // The page and the list never say two things.
      expect(list.some(({ other }) => other === DANA)).toBe(thread !== null);
      return thread !== null;
    },
  };
}
/** As from a profile and from Settings, where no page of Chats is. */
function elsewhere() {
  const { result } = renderHookWithClient(() => ({
    block: useBlockFlow(),
    unblock: useUnblockUser().unblock,
  }));
  return {
    block: async () => {
      act(() => {
        result.current.block.onOpen({ userId: DANA, handle: 'dana.okafor' });
      });
      act(() => {
        result.current.block.onConfirm();
      });
      await settled();
    },
    unblock: async () => {
      await act(() => result.current.unblock(DANA));
      await settled();
    },
  };
}

describe('a block outside of the chats', () => {
  it('hides the private chat at once, and an unblocking brings it back with its texts', async () => {
    const { isShown } = await chatting();
    const { block, unblock } = elsewhere();
    expect(await isShown()).toBe(true);
    await block();
    expect(await isShown()).toBe(false);
    await unblock();
    expect(await isShown()).toBe(true);
    // Nobody but the person said that to the server.
    expect(askedFor('DELETE')).toBe(1);
    expect(blocked.has(DANA)).toBe(false);
  });

  it('is not hidden by a block that the server did not take', async () => {
    const { isShown } = await chatting();
    blockAnswers = [apiError(500, 'internal')];
    await elsewhere().block();
    expect(await isShown()).toBe(true);
    expect(askedFor('POST')).toBe(1);
  });

  it('is not brought back by a list from before the block', async () => {
    const { isShown } = await chatting();
    let answerNow = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      answerNow = resolve;
    });
    listAnswers = [{ kind: 'held', ready, reply: listOf([]) }];
    const reading = opened().readBlocked();
    await settled();
    await elsewhere().block();
    answerNow();
    await reading;
    expect(await isShown()).toBe(false);
  });

  it('is not hidden again by a list from before the unblocking', async () => {
    const { isShown } = await chatting();
    const { block, unblock } = elsewhere();
    await block();
    let answerNow = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      answerNow = resolve;
    });
    listAnswers = [{ kind: 'held', ready, reply: listOf([DANA]) }];
    const reading = opened().readBlocked();
    await settled();
    await unblock();
    expect(await isShown()).toBe(true);
    answerNow();
    await reading;
    expect(await isShown()).toBe(true);
  });

  it('is told to the server once, and the newest word about somebody counts', async () => {
    const { isShown } = await chatting();
    const { block, unblock } = elsewhere();
    for (const times of [1, 2]) {
      await block();
      expect(await isShown()).toBe(false);
      await unblock();
      expect(await isShown()).toBe(true);
      expect([askedFor('POST'), askedFor('DELETE')]).toEqual([times, times]);
    }
    await block();
    await opened().readBlocked();
    expect(await isShown()).toBe(false);
    expect([askedFor('POST'), blocked.has(DANA)]).toEqual([3, true]);
  });

  it('here while one of the chats themselves still waits to be told ends with it', async () => {
    const { isShown } = await chatting();
    blockAnswers = [{ kind: 'network_error' }];
    await opened().chats.block({ person: DANA, isBlocked: true });
    await settled();
    expect(await isShown()).toBe(false);
    await elsewhere().unblock();
    expect(await isShown()).toBe(true);
    // The older word is not told any more.
    await opened().chats.sync(null);
    await settled();
    expect(blocked.has(DANA)).toBe(false);
    expect(await isShown()).toBe(true);
  });

  it('stays when it came with a report while an older unblocking was on its way', async () => {
    const { isShown } = await chatting();
    const { block, unblock } = elsewhere();
    await block();
    const { held, come } = late(DONE);
    unblockAnswers = [held];
    const unblocking = unblock();
    await settled();
    // The second one is for the word that is said once more as the older answer comes.
    blockAnswers = [{ kind: 'network_error' }, { kind: 'network_error' }];
    await opened().chats.report({ id: newId(), person: DANA });
    await settled();
    come();
    await unblocking;
    await settled();
    expect(await isShown()).toBe(false);
    // The server has not heard of it yet. It is still to be told, and counts more than the next list.
    expect(blocked.has(DANA)).toBe(false);
    await opened().readBlocked();
    expect(await isShown()).toBe(false);
  });

  it('stays when it came with a report in another tab meanwhile, and the server hears it again', async () => {
    const { isShown } = await chatting();
    const { block, unblock } = elsewhere();
    await block();
    const { held, come } = late(DONE);
    unblockAnswers = [held];
    const unblocking = unblock();
    await settled();
    const pages = oneOfMany({
      host: {
        ...browser,
        newId,
        later: (after, work) => {
          const timer = setTimeout(work, after * 1_000);
          return () => {
            clearTimeout(timer);
          };
        },
      },
      name: FIXTURE_USER_ID,
      open: () => Promise.reject(new Error('the first tab runs them')),
      onNews: () => undefined,
    });
    reportAnswers = [DONE];
    // The server takes the block first and the older unblocking after it.
    await chatsThrough(pages).report({ id: newId(), person: DANA });
    await settled();
    blocked.delete(DANA);
    come();
    await unblocking;
    await settled();
    expect(await isShown()).toBe(false);
    expect(blocked.has(DANA)).toBe(true);
    // One that is pressed after it counts.
    await unblock();
    expect(await isShown()).toBe(true);
    // It has gone once the first one is over.
    void pages.close();
  });

  it('is told to the server at once, whatever the tab that runs the chats does', async () => {
    const { isShown } = await chatting();
    let answer = (): void => undefined;
    vi.spyOn(opened().chats, 'beforeBlock').mockReturnValue(
      new Promise((_resolve, reject) => {
        answer = () => {
          reject(new AskedError('unknown_question'));
        };
      }),
    );
    await elsewhere().block();
    expect(blocked.has(DANA)).toBe(true);
    // A tab of an earlier version does not know the question, and is told as before.
    answer();
    await settled();
    expect(await isShown()).toBe(false);
  });

  it('from another device stays when an unblocking here is answered after it', async () => {
    const { isShown } = await chatting();
    const { block, unblock } = elsewhere();
    await block();
    const { held, come } = late(DONE);
    unblockAnswers = [held];
    const unblocking = unblock();
    await settled();
    blocked.add(DANA);
    come();
    await unblocking;
    await settled();
    expect(await isShown()).toBe(false);
  });

  it('is read from the server where the tab that runs the chats cannot be told', async () => {
    const { isShown } = await chatting();
    const { block, unblock } = elsewhere();
    vi.spyOn(opened().chats, 'heardBlock').mockRejectedValue(new AskedError('unknown_question'));
    await block();
    expect(await isShown()).toBe(false);
    await unblock();
    expect(await isShown()).toBe(true);
  });

  it('takes the list anew where the unblocking came from another device', async () => {
    const { isShown } = await chatting();
    await elsewhere().block();
    blocked.delete(DANA);
    expect(await isShown()).toBe(false);
    await opened().readBlocked();
    expect(await isShown()).toBe(true);
  });
});
