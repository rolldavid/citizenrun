import { act, fireEvent, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { useAgreementsGate } from './agreements-gate';

/** The requests for the sheet's frame, each answered when the case says so. */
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
vi.mock('./agreements-host', () => ({
  AgreementsHost: () => <div data-testid="system.agreements" />,
}));
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const onLogOut = vi.fn();

function Root({ isNeeded }: { isNeeded: boolean }): JSX.Element {
  const { screen: cover, overlay } = useAgreementsGate(isNeeded, onLogOut);
  return (
    <>
      <div data-testid="covers">{cover}</div>
      <div data-testid="overlay">{overlay}</div>
    </>
  );
}

const isEmpty = (testId: string): boolean => screen.getByTestId(testId).childElementCount === 0;

it('covers the app until the sheet is here, asks again where it does not come, then opens it', async () => {
  const { rerender } = renderWithProviders(<Root isNeeded={false} />);
  expect(code.asked).toHaveLength(0);
  expect([isEmpty('covers'), isEmpty('overlay')]).toEqual([true, true]);

  rerender(<Root isNeeded={true} />);
  expect(code.asked).toHaveLength(1);
  expect(screen.getByTestId('system.agreements-coming')).toBeTruthy();

  await act(async () => {
    code.asked[0]?.fail();
    await Promise.resolve();
  });
  // Whoever does not agree can leave.
  fireEvent.click(await screen.findByTestId('system.agreements-log-out'));
  expect(onLogOut).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByTestId('system.agreements-again'));
  expect(code.asked).toHaveLength(2);
  expect(isEmpty('covers')).toBe(false);

  await act(async () => {
    code.asked[1]?.come();
    await Promise.resolve();
  });
  expect(await screen.findByTestId('system.agreements')).toBeTruthy();
  expect(isEmpty('covers')).toBe(true);
});
