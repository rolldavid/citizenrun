import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import type * as OnDemand from '@/lib/on-demand';
import { renderWithProviders, setViewport } from '@/test/render';

import { AgreementsHost } from './agreements-host';

const code = vi.hoisted(() => ({ missing: true }));

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));
// The sheet's file as the network gives it: not at all, then on the next try.
vi.mock('./agreements-screen', () => ({
  AgreementsScreen: function ProbeSheet() {
    return <div data-testid="probe.sheet" />;
  },
}));
vi.mock('@/lib/on-demand', async (importOriginal) => {
  const actual = await importOriginal<typeof OnDemand>();
  return {
    ...actual,
    onDemand: <P extends object>(fetchParts: () => Promise<P>) =>
      actual.onDemand(async () => {
        if (code.missing) throw new Error('Loading module failed.');
        return fetchParts();
      }),
  };
});

beforeEach(() => {
  setViewport(430, 932);
});

it('keeps the app behind a dialog that asks again where the sheet did not come', async () => {
  renderWithProviders(<AgreementsHost />);
  const retry = await screen.findByTestId('system.agreements-retry');
  expect(screen.getByText('We updated our terms.')).toBeTruthy();
  // It has one way out: nobody goes on unasked.
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.getByTestId('system.agreements-failed')).toBeTruthy();

  code.missing = false;
  fireEvent.click(retry);
  expect(await screen.findByTestId('probe.sheet')).toBeTruthy();
  expect(screen.queryByTestId('system.agreements-failed')).toBeNull();
});
