import { act, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DeviceNow } from '@/lib/chats-questions';
import { privateChats } from '@/test/private-chats';
import { askedError } from '@/test/passkey-questions';
import { renderHookWithClient } from '@/test/render-hook';

import { useSealedDevice } from '../data/use-sealed-chats';

import { useFreshStart } from './use-fresh-start';

/** The sheet of a new sign-in: what was asked of it, and its answer. */
const sheet = vi.hoisted(() => ({ signInFirst: vi.fn<() => Promise<boolean>>() }));
vi.mock('@/lib/sign-in-first', () => ({ signInFirst: sheet.signInFirst }));
vi.mock('@/features/auth', () => ({
  useReauth: () => ({
    vm: { open: false },
    run: (_: unknown, go: () => void) => {
      go();
    },
    openFor: vi.fn(),
  }),
  useLentReauth: ({ vm }: { vm: unknown }) => vm,
}));
vi.mock('@/features/system', () => ({ useMe: () => ({ me: null }) }));

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}
const refused = (detail: string): Error => askedError('refused', detail);

function start(device: Partial<DeviceNow> = {}) {
  const open = privateChats('an-account');
  Object.assign(open.now.device, device);
  const { result } = renderHookWithClient(() => ({
    ...useFreshStart(open),
    device: useSealedDevice(open).data,
  }));
  const answered = () =>
    waitFor(() => {
      expect(result.current.device).toBeDefined();
    });
  const press = async (): Promise<string> => {
    act(() => {
      result.current.starting.onStart();
    });
    expect(result.current.starting.state).toBe('busy');
    await flush();
    return result.current.starting.state;
  };
  return { startFresh: open.chats.startFresh, result, press, answered };
}

beforeEach(() => {
  sheet.signInFirst.mockReset().mockResolvedValue(true);
});

describe('beginning private chats with one press', () => {
  it('takes the place of none where the person never had any, and is no failure where another was first', async () => {
    const none = start({ state: 'new', hasNoList: true });
    await none.answered();
    none.startFresh.mockRejectedValueOnce(askedError('begun_elsewhere'));
    expect(await none.press()).toBe('resting');
    expect(none.startFresh.mock.calls).toEqual([[{ isFirst: true }]]);
    // The same answer closes the question.
    none.startFresh.mockRejectedValueOnce(askedError('begun_elsewhere'));
    act(() => {
      none.result.current.onSync(false);
    });
    act(() => none.result.current.sync?.onFresh());
    await flush();
    expect(none.result.current.sync).toMatchObject({ open: false, isBroken: false });
    expect(none.startFresh).toHaveBeenLastCalledWith({ isFirst: true });
  });

  it('gives the old ones up where there are some', async () => {
    const some = start({ state: 'new', hasNoList: false, hasOthers: true });
    await some.answered();
    await some.press();
    expect(some.startFresh.mock.calls).toEqual([[null]]);
  });

  it('gives nothing up before this device has answered', async () => {
    const { startFresh, press } = start({ state: 'new', hasNoList: false, hasOthers: true });
    await press();
    expect(startFresh.mock.calls).toEqual([[{ isFirst: true }]]);
  });

  it('goes at once, and says that it failed', async () => {
    const { startFresh, press } = start();
    startFresh.mockRejectedValueOnce(askedError('offline'));
    expect(await press()).toBe('failed');
    expect(await press()).toBe('resting');
    expect(sheet.signInFirst).not.toHaveBeenCalled();
  });

  it('goes on by itself after a new sign-in where the server wants one, and asks for no second', async () => {
    const { startFresh, press } = start();
    startFresh.mockRejectedValueOnce(refused('recent_sign_in_required'));
    expect(await press()).toBe('resting');
    expect(startFresh).toHaveBeenCalledTimes(2);
    startFresh.mockClear().mockRejectedValue(refused('recent_sign_in_required'));
    expect(await press()).toBe('failed');
    expect(startFresh).toHaveBeenCalledTimes(2);
  });

  it('does nothing where the person closes that sheet, or where it waits for its hour', async () => {
    const { startFresh, press } = start();
    sheet.signInFirst.mockResolvedValueOnce(false);
    startFresh.mockRejectedValueOnce(refused('recent_sign_in_required'));
    expect(await press()).toBe('resting');
    expect(startFresh).toHaveBeenCalledTimes(1);
    startFresh.mockRejectedValueOnce(refused('wait_after_return'));
    expect(await press()).toBe('resting');
  });
});

describe('starting over after the question', () => {
  it('closes the question where it waits for its hour: the page says when', async () => {
    const { startFresh, result } = start();
    act(() => {
      result.current.onSync(false);
    });
    startFresh.mockRejectedValueOnce(refused('wait_after_return'));
    act(() => {
      result.current.sync?.onFresh();
    });
    await flush();
    expect(result.current.sync).toMatchObject({ open: false, isBroken: false });
  });
});
