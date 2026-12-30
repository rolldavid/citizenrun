import { act, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import type * as OnDemand from '@/lib/on-demand';
import { setViewerPresence } from '@/lib/viewer';
import { askedCodeSettles, forgetLoadedCode } from '@/test/on-demand';
import { resetNudgeVisitForTests } from '@/test/nudges';
import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';
import { renderWithProviders } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import { requestNudge } from '../index';
import { LateNudgeSlot } from './late-nudge-slot';

const code = vi.hoisted(() => ({ asked: 0, fails: false }));
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { useTestIsFocused } = await import('@/test/router');
  return { ...routerModule, useIsFocused: useTestIsFocused };
});
vi.mock('@/lib/on-demand', async (importOriginal) => {
  const { onDemandAnew } = await import('@/test/on-demand');
  const real = onDemandAnew(await importOriginal<typeof OnDemand>());
  return {
    ...real,
    onDemand: <P,>(fetchParts: () => Promise<P>) =>
      real.onDemand(async () => {
        code.asked += 1;
        await Promise.resolve();
        if (code.fails) throw new Error('Loading module failed.');
        return fetchParts();
      }),
  };
});
vi.mock('@/platform/links', () => import('@/test/platform/links'));
vi.mock('@/platform/storage', () => import('@/test/platform/storage'));
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const PATH = '/office/clerk';
const NUDGE = 'nudge.after_follow_office';
const settle = (): Promise<void> => act(askedCodeSettles);

beforeEach(() => {
  forgetLoadedCode();
  resetRouterMock();
  setRoute(PATH);
  linksFake.reset();
  resetNudgeVisitForTests();
  linksFake.appPromotionSupported = true;
  setViewerPresence('signedIn');
  // The announcement bar was closed: nothing holds an inline nudge back.
  storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
  Object.assign(code, { asked: 0, fails: false });
});

it('loads its code ahead and draws nothing while no action has asked for the nudge', async () => {
  const { container } = renderWithProviders(
    <LateNudgeSlot slot="after_follow_office" eligible={true} />,
  );
  const empty = container.innerHTML;
  expect(code.asked).toBe(0);
  act(() => {
    linksFake.beQuiet();
  });
  await settle();
  expect(code.asked).toBe(1);
  expect(container.innerHTML).toBe(empty);
  act(() => {
    requestNudge('after_follow_office', PATH);
  });
  await settle();
  expect(screen.getByTestId(NUDGE)).toBeTruthy();
  expect(code.asked).toBe(1);
});

it('loads it with the action where that is sooner, and the nudge comes whole', async () => {
  renderWithProviders(<LateNudgeSlot slot="after_follow_office" eligible={true} />);
  act(() => {
    requestNudge('after_follow_office', PATH);
  });
  expect(code.asked).toBe(1);
  expect(screen.queryByTestId(NUDGE)).toBeNull();
  await settle();
  expect(screen.getByTestId(NUDGE)).toBeTruthy();
  expect(screen.getByTestId(`${NUDGE}-button`)).toBeTruthy();
});

it('leaves the page without a nudge where the code does not come', async () => {
  code.fails = true;
  const { container } = renderWithProviders(
    <LateNudgeSlot slot="after_follow_office" eligible={true} />,
  );
  const empty = container.innerHTML;
  act(() => {
    requestNudge('after_follow_office', PATH);
  });
  await settle();
  expect(container.innerHTML).toBe(empty);
});
