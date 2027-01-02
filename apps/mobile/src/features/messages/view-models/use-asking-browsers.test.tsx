import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useAskingBrowsers } from './use-asking-browsers';

const STORE = '01890000-0000-7000-8000-0000000000c1';
const OTHER_STORE = '01890000-0000-7000-8000-0000000000c2';
const [FIRST, SECOND, OWN] = ['d1', 'd2', 'd3'].map(
  (end) => `01890000-0000-7000-8000-0000000000${end}`,
) as [string, string, string];
const rowOf = (session: string, store = STORE, isMine = false) => ({
  ...{ store, session, isMine, browser: { name: 'Chrome', system: 'Mac' } },
  ...{ asideAt: '2027-01-01T12:00:00.000Z', askedAt: '2027-01-01T12:05:00.000Z' },
  signedInAt: '2027-01-01T12:04:00.000Z',
});

let stub: ApiStub;
let stores: ReturnType<typeof rowOf>[];
let answer: number;
const yeses = () =>
  stub.requests.filter(({ method }) => method === 'POST').map(({ path, body }) => ({ path, body }));
const openPath = (store: string) => `/v1/protected-stores/${store}/open`;
const endPath = (store: string) => `/v1/protected-stores/${store}/end`;

beforeEach(() => {
  localStorage.clear();
  stores = [];
  answer = 204;
  const open = () =>
    answer === 204
      ? ({ kind: 'empty', status: 204 } as const)
      : apiError(answer, answer === 404 ? 'not_found' : 'internal');
  stub = installApiStub([
    { method: 'GET', path: '/v1/protected-stores/aside', reply: () => json(200, { stores }) },
    { method: 'POST', path: openPath(STORE), reply: open },
    { method: 'POST', path: openPath(OTHER_STORE), reply: open },
    { method: 'POST', path: endPath(STORE), reply: open },
  ]);
  configureTestApiClient();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function asking(isHere = true) {
  const { result } = renderHookWithClient(() => useAskingBrowsers(FIXTURE_USER_ID, isHere));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  return result;
}
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

describe('a browser that asks for the chats closed in it', () => {
  it('is not asked for where the chats are not open, and is never this browser itself', async () => {
    stores = [rowOf(OWN, STORE, true)];
    expect((await asking()).current).toBeNull();
    stub.requests.length = 0;
    stores = [rowOf(FIRST)];
    expect((await asking(false)).current).toBeNull();
    expect(stub.requests).toEqual([]);
  });

  it('gets the yes for its one login, and is gone then', async () => {
    stores = [rowOf(FIRST)];
    const now = await asking();
    expect(now.current).toMatchObject({
      place: { kind: 'browser', name: 'Chrome on a Mac' },
      signedInAt: '2027-01-01T12:04:00.000Z',
      asksToo: false,
    });
    stores = [];
    act(() => now.current?.onGo());
    await settle();
    expect(yeses()).toEqual([{ path: openPath(STORE), body: { session: FIRST } }]);
    expect(now.current).toBeNull();
  });

  it('is not asked about again after the no, which sends nothing', async () => {
    stores = [rowOf(FIRST)];
    const now = await asking();
    act(() => now.current?.onNo());
    expect(now.current).toMatchObject({ isRefused: true, isBusy: false });
    act(() => now.current?.onClose());
    expect(now.current).toBeNull();
    expect((await asking()).current).toBeNull();
    expect(yeses()).toEqual([]);
    // A later login is another question.
    stores = [rowOf(SECOND)];
    expect((await asking()).current).not.toBeNull();
  });

  it('is told apart from another login that asks for the same chats, one after the other', async () => {
    stores = [rowOf(FIRST), rowOf(SECOND)];
    const now = await asking();
    expect(now.current?.asksToo).toBe(true);
    act(() => now.current?.onClose());
    expect(now.current?.asksToo).toBe(true);
    act(() => now.current?.onGo());
    await settle();
    expect(yeses()).toEqual([{ path: openPath(STORE), body: { session: SECOND } }]);
  });

  it.each([
    ['', 204],
    [', also where it is logged out already', 404],
  ])('is logged out after the no, and nobody else%s', async (_name, status) => {
    stores = [rowOf(FIRST), rowOf(SECOND)];
    const now = await asking();
    act(() => now.current?.onNo());
    answer = status;
    act(() => now.current?.onLogOut());
    await settle();
    expect(yeses()).toEqual([{ path: endPath(STORE), body: { session: FIRST } }]);
    // The next one is a question of its own.
    expect(now.current).toMatchObject({ isRefused: false, isBusy: false, isFailed: false });
    act(() => now.current?.onGo());
    await settle();
    expect(yeses()[1]).toEqual({ path: openPath(STORE), body: { session: SECOND } });
  });

  it('stays there to be logged out where that did not arrive', async () => {
    stores = [rowOf(FIRST)];
    const now = await asking();
    act(() => now.current?.onNo());
    answer = 500;
    act(() => now.current?.onLogOut());
    await settle();
    expect(now.current).toMatchObject({ isRefused: true, isFailed: true, isBusy: false });
    act(() => now.current?.onClose());
    expect(now.current).toBeNull();
  });

  it('stays on the screen while it asks, whoever comes in between: the yes is for the one that was read', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stores = [rowOf(FIRST)];
    const now = await asking();
    expect(now.current?.asksToo).toBe(false);
    stores = [rowOf(SECOND), rowOf(FIRST)];
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(now.current?.asksToo).toBe(true);
    act(() => now.current?.onGo());
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(yeses()).toEqual([{ path: openPath(STORE), body: { session: FIRST } }]);
  });

  it('has nothing to do with one that asks for other chats', async () => {
    stores = [rowOf(FIRST), rowOf(SECOND, OTHER_STORE)];
    expect((await asking()).current?.asksToo).toBe(false);
  });

  it.each([
    ['says so where the yes did not arrive', 500, true],
    ['does not where there is nobody left to let in', 404, false],
  ])('%s', async (_name, status, isFailed) => {
    stores = [rowOf(FIRST)];
    const now = await asking();
    answer = status;
    act(() => now.current?.onGo());
    await settle();
    expect(now.current).toMatchObject({ isFailed, isBusy: false });
  });
});
