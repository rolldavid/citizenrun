import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { signInFirst } from '@/lib/sign-in-first';

import type { ReauthViewModel } from './reauth.types';
import { useLentReauth } from './use-lent-reauth';
import type { Reauth } from './use-reauth';

function lend() {
  const openFor = vi.fn<Reauth['openFor']>();
  const reauthWith = (open: boolean): Reauth => ({
    vm: { open, onClose: vi.fn() } as unknown as ReauthViewModel,
    run: vi.fn(),
    openFor,
  });
  const hook = renderHook(({ open }) => useLentReauth(reauthWith(open)), {
    initialProps: { open: false },
  });
  const ask = (): Promise<boolean> => {
    const asked = signInFirst();
    hook.rerender({ open: true });
    return asked;
  };
  return { ...hook, ask, openFor };
}

describe('the sign-in sheet that a page lends', () => {
  it('says yes after a sign-in, also as the sheet closes in the same moment', async () => {
    const { ask, openFor, rerender } = lend();
    const asked = ask();
    act(() => {
      openFor.mock.calls[0]?.[0]();
    });
    rerender({ open: false });
    await expect(asked).resolves.toBe(true);
  });

  it('says no where the person closes it, and where it leads them to another page', async () => {
    const { ask, result, rerender } = lend();
    const closed = ask();
    act(() => {
      result.current.onClose();
    });
    await expect(closed).resolves.toBe(false);
    rerender({ open: false });
    const led = ask();
    rerender({ open: false });
    await expect(led).resolves.toBe(false);
  });
});
