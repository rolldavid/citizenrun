import { ApiError } from '@citizenrun/shared';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRepostFlow } from './use-repost-flow';

// The mutations answer when the test says so.
type Pending = { resolve: () => void; reject: (error: unknown) => void };
const calls: { kind: 'repost' | 'shareOffice'; id: string; note: string | null }[] = [];
const pending: Pending[] = [];

function held(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    pending.push({ resolve, reject });
  });
}

vi.mock('../data/use-repost-mutations', () => ({
  useRepostMutations: () => ({
    repost: (id: string, note: string | null) => {
      calls.push({ kind: 'repost', id, note });
      return held();
    },
    undo: () => undefined,
    shareOffice: (id: string, note: string | null) => {
      calls.push({ kind: 'shareOffice', id, note });
      return held();
    },
  }),
}));

const POST_ID = '01890000-0000-7000-8000-000000000711';
const OFFICE_ID = '01890000-0000-7000-8000-000000000701';

beforeEach(() => {
  calls.length = 0;
  pending.length = 0;
});

/** Answers the oldest waiting request: 'ok' resolves it, anything else rejects it with that value. */
async function answer(outcome: unknown): Promise<void> {
  const next = pending.shift();
  if (next === undefined) throw new Error('no request is waiting');
  await act(async () => {
    if (outcome === 'ok') next.resolve();
    else next.reject(outcome);
    await Promise.resolve();
  });
}

describe('useRepostFlow', () => {
  it('a post repost succeeds, closes and calls onDone once', async () => {
    const onDone = vi.fn();
    const hook = renderHook(() => useRepostFlow({ onDone }));
    expect(hook.result.current.target).toBeNull();

    act(() => {
      hook.result.current.onOpen({ kind: 'post', postId: POST_ID });
    });
    expect(hook.result.current.target).toEqual({ kind: 'post', postId: POST_ID });
    act(() => {
      hook.result.current.onConfirm('  Worth a read  ');
    });
    expect(hook.result.current.status).toBe('sending');
    expect(calls).toEqual([{ kind: 'repost', id: POST_ID, note: 'Worth a read' }]);

    await answer('ok');
    expect(hook.result.current).toMatchObject({
      target: null,
      status: 'idle',
      errorCode: null,
      notice: null,
    });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith({ kind: 'post', postId: POST_ID });
  });

  it('a note of spaces is sent as null', () => {
    const hook = renderHook(() => useRepostFlow());
    act(() => {
      hook.result.current.onOpen({ kind: 'post', postId: POST_ID });
    });
    act(() => {
      hook.result.current.onConfirm('   ');
    });
    expect(calls).toEqual([{ kind: 'repost', id: POST_ID, note: null }]);
  });

  it('links_not_allowed keeps the dialog open with the code', async () => {
    const onDone = vi.fn();
    const hook = renderHook(() => useRepostFlow({ onDone }));
    act(() => {
      hook.result.current.onOpen({ kind: 'post', postId: POST_ID });
    });
    act(() => {
      hook.result.current.onConfirm('https://example.test');
    });
    await answer(new ApiError('links_not_allowed'));
    expect(hook.result.current).toMatchObject({
      target: { kind: 'post', postId: POST_ID },
      status: 'error',
      errorCode: 'links_not_allowed',
    });
    expect(onDone).not.toHaveBeenCalled();

    // The person edits the line and tries again.
    act(() => {
      hook.result.current.onConfirm('Worth a read');
    });
    expect(hook.result.current.status).toBe('sending');
    expect(hook.result.current.errorCode).toBeNull();
    await answer('ok');
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('a second confirm while sending sends one request', async () => {
    const hook = renderHook(() => useRepostFlow());
    act(() => {
      hook.result.current.onOpen({ kind: 'post', postId: POST_ID });
    });
    act(() => {
      hook.result.current.onConfirm(null);
      hook.result.current.onConfirm(null);
    });
    act(() => {
      hook.result.current.onConfirm(null);
      // Closing or opening another target is ignored while sending.
      hook.result.current.onClose();
      hook.result.current.onOpen({ kind: 'office', officeId: OFFICE_ID });
    });
    expect(calls).toHaveLength(1);
    expect(hook.result.current.target).toEqual({ kind: 'post', postId: POST_ID });
    await answer('ok');
    expect(hook.result.current.target).toBeNull();
  });

  it('an office share succeeds and raises the notice', async () => {
    const onDone = vi.fn();
    const hook = renderHook(() => useRepostFlow({ onDone }));
    act(() => {
      hook.result.current.onOpen({ kind: 'office', officeId: OFFICE_ID });
    });
    act(() => {
      hook.result.current.onConfirm(null);
    });
    expect(calls).toEqual([{ kind: 'shareOffice', id: OFFICE_ID, note: null }]);
    await answer('ok');
    expect(hook.result.current.notice).toEqual({ seq: 1, kind: 'officeShared' });
    expect(hook.result.current.target).toBeNull();
    expect(onDone).toHaveBeenCalledWith({ kind: 'office', officeId: OFFICE_ID });

    act(() => {
      hook.result.current.onOpen({ kind: 'office', officeId: OFFICE_ID });
    });
    act(() => {
      hook.result.current.onConfirm('Run for this');
    });
    await answer('ok');
    expect(hook.result.current.notice).toEqual({ seq: 2, kind: 'officeShared' });
  });

  it('a network failure shows internal', async () => {
    const hook = renderHook(() => useRepostFlow());
    act(() => {
      hook.result.current.onOpen({ kind: 'post', postId: POST_ID });
    });
    act(() => {
      hook.result.current.onConfirm(null);
    });
    await answer(new TypeError('Failed to fetch'));
    expect(hook.result.current.status).toBe('error');
    expect(hook.result.current.errorCode).toBe('internal');
  });

  it('closing without sending sends nothing', () => {
    const hook = renderHook(() => useRepostFlow());
    act(() => {
      hook.result.current.onOpen({ kind: 'post', postId: POST_ID });
    });
    act(() => {
      hook.result.current.onClose();
    });
    expect(hook.result.current.target).toBeNull();
    act(() => {
      hook.result.current.onConfirm('late');
    });
    expect(calls).toEqual([]);
  });
});
