import { FakeClock } from '@citizenrun/shared/testing';
import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { CAMPAIGNS_KNOWN, SEAT_KNOWN } from '@/lib/view-models/__fixtures__/race-campaigns';
import { renderWithProviders } from '@/test/render';

import { RaceMoneyBlock, SeatMoneyBlock } from './blocks';

// react-native-svg names its CommonJS build as `main`. The test resolver picks that build, and it
// loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const net = vi.hoisted(() => ({ down: true, asked: 0 }));
vi.mock('@citizenrun/shared', async (original) => ({
  ...(await original<object>()),
  loadRecordCatalogs: (): Promise<void> => {
    net.asked += 1;
    return net.down ? Promise.reject(new Error('no connection')) : Promise.resolve();
  },
}));

const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };
const BIND = {
  ctx,
  holderIds: [],
  severalSeats: false,
  level: 'federal',
  outsideUnknown: false,
  testID: 'office.race-money',
} as const;

const settled = (): Promise<void> =>
  act(async () => {
    await vi.dynamicImportSettled();
  });

describe('the money blocks while their code loads', () => {
  it('keep room for the people known, offer to try again when it fails, and then draw', async () => {
    renderWithProviders(
      <>
        <RaceMoneyBlock race={CAMPAIGNS_KNOWN} {...BIND} />
        <SeatMoneyBlock seat={SEAT_KNOWN} ctx={ctx} testID="office.seat-money" />
      </>,
    );
    const tall = [...document.querySelectorAll<HTMLElement>('*')].map(
      (each) => parseFloat(getComputedStyle(each).height) || 0,
    );
    expect(Math.max(...tall)).toBeGreaterThan(CAMPAIGNS_KNOWN.campaigns.length * 44);
    await settled();
    // One way to try again for both, and no placeholder that stays for good.
    expect(screen.queryByTestId('office.race-money')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    expect(net.asked).toBe(1);

    net.down = false;
    fireEvent.click(screen.getByTestId('office.race-money-again'));
    await settled();
    expect(net.asked).toBe(2);
    expect(screen.getByTestId('office.race-money')).toBeTruthy();
    expect(screen.getByTestId('office.seat-money')).toBeTruthy();
    expect(screen.queryByTestId('office.race-money-again')).toBeNull();
  });
});
