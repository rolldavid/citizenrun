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
  AgreementsScreen: () => <div data-testid="system.agreements" />,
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

it('asks again where the code of the sheet did not come, and lets nobody past until it has', async () => {
  renderWithProviders(<AgreementsHost />);
  expect(screen.queryByTestId(FAILED)).toBeNull();
  expect(code.asked).toHaveLength(1);

  await act(async () => {
    code.asked[0]?.fail();
    await Promise.resolve();
  });
  expect(await screen.findByTestId(FAILED)).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
  expect(screen.getByTestId(FAILED)).toBeTruthy();

  fireEvent.click(screen.getByTestId('system.agreements-retry'));
  expect(code.asked).toHaveLength(2);
  await act(async () => {
    code.asked[1]?.come();
    await Promise.resolve();
  });
  expect(await screen.findByTestId('system.agreements')).toBeTruthy();
  expect(screen.queryByTestId(FAILED)).toBeNull();
});
