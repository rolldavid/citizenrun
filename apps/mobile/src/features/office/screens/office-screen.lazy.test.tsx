import { act, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/office/view-models/office.fixtures';
import { renderWithProviders, setViewport } from '@/test/render';

import { OfficeScreenView } from './office-screen';

// The fetch of what draws a loaded office, held by the test: it waits until `settle` is called,
// then arrives or fails as `fails` says.
const fetching = vi.hoisted(() => {
  const state = {
    fails: false,
    asked: 0,
    waiting: Promise.resolve(),
    settle: (): void => undefined,
    hold(): void {
      state.waiting = new Promise<void>((resolve) => {
        state.settle = resolve;
      });
    },
  };
  return state;
});

vi.mock('@/features/office/components/office-page', async () => {
  fetching.asked += 1;
  await fetching.waiting;
  if (fetching.fails) {
    throw new Error('the code of the page did not arrive');
  }
  return {
    OfficePage: (): ReactElement => createElement('div', { 'data-testid': 'stand-in.office-page' }),
  };
});

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const COMPACT = [390, 844] as const;
const STAND_IN = 'stand-in.office-page';
const RETRY = 'office.screen-retry';

/** The loading blocks and nothing of the office: no heading, no page and no state. */
function expectLoadingBlocks(): void {
  const root = screen.getByTestId('office.loading');
  expect(within(root).queryByRole('heading')).toBeNull();
  // One busy indicator is announced; the other blocks are out of a screen reader's way.
  expect(within(root).getAllByRole('progressbar')).toHaveLength(1);
  expect(screen.queryByTestId(STAND_IN)).toBeNull();
  expect(screen.queryByTestId(RETRY)).toBeNull();
}

describe('OfficeScreenView before the code of a loaded office has arrived', () => {
  // One case, in the order a visit takes: the parts are kept for the life of the app once they
  // have arrived, so a second case would start with them.
  it('keeps the loading blocks, says when the code cannot be fetched, and draws after another try', async () => {
    setViewport(...COMPACT);
    fetching.fails = true;
    fetching.hold();
    // A visitor with no session on the web: the screen tells the footer's chrome once it has
    // drawn in the server hero's place.
    const onReady = vi.fn();
    const office = fixtures.officeLoggedOut;
    if (office.status !== 'ready' || office.data.publicPage === null) {
      throw new Error('the fixture is not a public page');
    }
    const vm = {
      ...office,
      data: { ...office.data, publicPage: { ...office.data.publicPage, onReady } },
    };
    renderWithProviders(<OfficeScreenView vm={vm} />);

    // The office has answered and the page's code has not: the blocks a loading page has.
    expectLoadingBlocks();
    await vi.waitFor(() => {
      expect(fetching.asked).toBe(1);
    });
    // Under the loading blocks the server's hero stays.
    expect(onReady).not.toHaveBeenCalled();

    // The code cannot be fetched: the screen says so, as it does for an office that did not load.
    await act(async () => {
      fetching.settle();
      await Promise.resolve();
    });
    expect(
      await screen.findByRole('heading', { level: 1, name: "This didn't load." }),
    ).toBeTruthy();
    expect(screen.getByText('Something went wrong. Try again.')).toBeTruthy();
    expect(screen.queryByTestId(STAND_IN)).toBeNull();
    // The sentence is the screen's own: the hero leaves for it.
    expect(onReady).toHaveBeenCalledTimes(1);

    // Another try asks again, and waits in the loading blocks.
    fetching.fails = false;
    fetching.hold();
    fireEvent.click(screen.getByTestId(RETRY));
    await vi.waitFor(() => {
      expect(fetching.asked).toBe(2);
    });
    expectLoadingBlocks();

    // The code arrives: the page is drawn.
    await act(async () => {
      fetching.settle();
      await Promise.resolve();
    });
    expect(await screen.findByTestId(STAND_IN)).toBeTruthy();
    expect(screen.queryByTestId('office.loading')).toBeNull();
    expect(onReady).toHaveBeenCalledTimes(1);
  });
});
