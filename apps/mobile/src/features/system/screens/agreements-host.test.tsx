import { act, fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { AgreementsHost } from './agreements-host';

/** The requests for the sheet's code, each answered when the case says so. */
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
vi.mock('./agreements-screen', () => ({
  AgreementsScreen: ({ takesOver }: { takesOver: boolean }) => (
    <div data-testid="system.agreements" data-takes-over={takesOver} />
  ),
}));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const FAILED = 'system.agreements-failed';
const WAITING = 'system.agreements-waiting';

/** A sheet stands, and the keys that close a sheet do nothing. */
function expectHeld(testId: string): void {
  expect(screen.getByTestId(testId).getAttribute('role')).toBe('dialog');
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
  expect(screen.getByTestId(testId)).toBeTruthy();
}

it('asks again where the code of the sheet did not come, and lets nobody past until it has', async () => {
  renderWithProviders(<AgreementsHost />);
  // Nothing was drawn while the code was on its way, and the app under it could be used.
  expectHeld(WAITING);
  expect(screen.queryByTestId(FAILED)).toBeNull();
  expect(code.asked).toHaveLength(1);

  await act(async () => {
    code.asked[0]?.fail();
    await Promise.resolve();
  });
  expect(await screen.findByTestId(FAILED)).toBeTruthy();
  expectHeld(FAILED);
  // Whoever does not agree can still leave, as on the sheet itself.
  const leave = screen.getByTestId('system.agreements-delete');
  expect(leave.getAttribute('href')).toBe('/settings/delete-account');
  expect(leave.textContent).toBe('delete your account');
  expect(leave.parentElement?.textContent).toBe(
    'If you do not agree, you can delete your account.',
  );

  fireEvent.click(screen.getByTestId('system.agreements-retry'));
  expect(code.asked).toHaveLength(2);
  expectHeld(WAITING);
  expect(screen.queryByTestId(FAILED)).toBeNull();
  await act(async () => {
    code.asked[1]?.come();
    await Promise.resolve();
  });
  // It stands where the waiting one stood, with no entrance of its own.
  const sheet = await screen.findByTestId('system.agreements');
  expect(sheet.getAttribute('data-takes-over')).toBe('true');
  expect(screen.queryByTestId(FAILED)).toBeNull();
  expect(screen.queryByTestId(WAITING)).toBeNull();
});
