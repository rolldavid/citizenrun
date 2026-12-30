import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { linksFake } from '@/test/platform/links';

import { LIVE_CODE_RETRY_MS, LiveSlot } from './live-slot';

const code = vi.hoisted(() => ({ asked: 0, comes: true, mounted: 0 }));

vi.mock('./live-code', () => ({
  loadLiveUpdates: () => {
    code.asked += 1;
    if (!code.comes) return Promise.reject(new Error('the file did not come'));
    return Promise.resolve({
      LiveUpdates: () => {
        code.mounted += 1;
        return null;
      },
    });
  },
}));

const settle = (ms = 0): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(code, { asked: 0, comes: true, mounted: 0 });
});

afterEach(() => {
  vi.useRealTimers();
  resetSessionPresence();
});

describe('LiveSlot', () => {
  it('asks for nothing while it is not known who is here, and for a visitor', async () => {
    render(<LiveSlot />);
    await settle(LIVE_CODE_RETRY_MS);
    act(() => {
      setSessionPresence('absent');
    });
    await settle(LIVE_CODE_RETRY_MS);
    expect(code.asked).toBe(0);
  });

  it('is there before Me where the page was written for an account', async () => {
    linksFake.scriptPageViewer('account');
    render(<LiveSlot />);
    await settle();
    expect(code).toMatchObject({ asked: 1, mounted: 1 });
  });

  it('comes with a sign-in, and stays for the next one', async () => {
    render(<LiveSlot />);
    for (const presence of ['present', 'absent', 'present'] as const) {
      act(() => {
        setSessionPresence(presence);
      });
      await settle();
    }
    expect(code.asked).toBe(1);
    expect(code.mounted).toBeGreaterThan(0);
  });

  it('asks again where the code did not come, and never once it is gone', async () => {
    code.comes = false;
    const { unmount } = render(<LiveSlot />);
    act(() => {
      setSessionPresence('present');
    });
    await settle();
    expect(code).toMatchObject({ asked: 1, mounted: 0 });
    code.comes = true;
    await settle(LIVE_CODE_RETRY_MS);
    expect(code).toMatchObject({ asked: 2, mounted: 1 });
    unmount();

    code.comes = false;
    const gone = render(<LiveSlot />);
    await settle();
    gone.unmount();
    await settle(LIVE_CODE_RETRY_MS);
    expect(code.asked).toBe(3);
  });
});
