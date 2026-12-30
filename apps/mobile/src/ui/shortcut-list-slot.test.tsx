import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { linksFake } from '@/test/platform/links';
import { renderWithProviders } from '@/test/render';
import { resetRouterMock } from '@/test/router-mock';

import { SHORTCUT_LIST_RETRY_MS, ShortcutListSlot } from './shortcut-list-slot';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);

/** The requests for the dialog's code, each answered when the case says so. */
const code = vi.hoisted(() => ({ asked: [] as { come: () => void; fail: () => void }[] }));

vi.mock('@/lib/on-demand', async (importOriginal) => {
  const actual = await importOriginal<{ onDemand: (fetch: () => Promise<unknown>) => unknown }>();
  return {
    ...actual,
    onDemand: (fetchParts: () => Promise<unknown>) =>
      actual.onDemand(
        () =>
          new Promise((resolve, reject) => {
            code.asked.push({
              come: () => {
                resolve(fetchParts());
              },
              fail: () => {
                reject(new Error('the code did not come'));
              },
            });
          }),
      ),
  };
});
vi.mock('./shortcut-list-host', () => ({
  ShortcutListHost: ({ count, onClose }: { count: number; onClose: () => void }) => (
    <button type="button" data-testid="shortcuts.dialog" onClick={onClose}>
      {count}
    </button>
  ),
}));

beforeEach(() => {
  resetRouterMock();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
});

it('asks for the dialog at the press, and again where it does not come, and opens it then', async () => {
  renderWithProviders(<ShortcutListSlot />);
  expect(code.asked).toHaveLength(0);
  act(() => {
    linksFake.emitKey({
      key: '?',
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      inTextField: false,
      preventDefault: () => undefined,
    });
  });
  expect(code.asked).toHaveLength(1);
  await act(async () => {
    code.asked[0]?.fail();
    await Promise.resolve();
  });
  act(() => {
    vi.advanceTimersByTime(SHORTCUT_LIST_RETRY_MS);
  });
  await waitFor(() => {
    expect(code.asked).toHaveLength(2);
  });
  await act(async () => {
    code.asked[1]?.come();
    await Promise.resolve();
  });
  const dialog = await screen.findByTestId('shortcuts.dialog');
  act(() => {
    dialog.click();
  });
  expect(screen.queryByTestId('shortcuts.dialog')).toBeNull();
});
