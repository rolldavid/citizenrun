import { act, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/post/view-models/post.fixtures';
import { renderWithProviders, setViewport } from '@/test/render';

import { PostScreenView } from './post-screen';

// The fetch of what draws a loaded post, held by the test: it waits until `settle` is called, then
// arrives or fails as `fails` says.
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

vi.mock('@/features/post/components/post-ready', async () => {
  fetching.asked += 1;
  await fetching.waiting;
  if (fetching.fails) {
    throw new Error('the code of the post did not arrive');
  }
  return {
    PostReady: (): ReactElement => createElement('div', { 'data-testid': 'stand-in.post-ready' }),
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

const COMPACT = [430, 932] as const;
const STAND_IN = 'stand-in.post-ready';

/** The loading frame and nothing of the post: the titled frame, its blocks, no card and no state. */
function expectLoadingFrame(): void {
  const root = screen.getByTestId('post.screen');
  expect(screen.getByRole('heading', { level: 1, name: 'Post' })).toBeTruthy();
  expect(within(root).getAllByRole('progressbar').length).toBeGreaterThanOrEqual(1);
  expect(screen.queryByTestId(STAND_IN)).toBeNull();
  expect(screen.queryByTestId('post.retry')).toBeNull();
}

describe('PostScreenView before the code of a loaded post has arrived', () => {
  // One case, in the order a visit takes: the parts are kept for the life of the app once they
  // have arrived, so a second case would start with them.
  it('keeps the loading frame, says when the code cannot be fetched, and draws after another try', async () => {
    setViewport(...COMPACT);
    fetching.fails = true;
    fetching.hold();
    // A visitor with no session on the web: the screen tells the footer's chrome once it has
    // drawn in the server hero's place.
    const onReady = vi.fn();
    const post = fixtures.postSignedOut;
    if (post.data.publicPage === null) {
      throw new Error('the fixture is not a public page');
    }
    const vm = {
      ...post,
      data: { ...post.data, publicPage: { ...post.data.publicPage, onReady } },
    };
    renderWithProviders(<PostScreenView vm={vm} />);

    // The post has answered and its code has not: the frame a loading post has, with no jump to it.
    expectLoadingFrame();
    await vi.waitFor(() => {
      expect(fetching.asked).toBe(1);
    });
    // Under the loading frame the server's hero stays.
    expect(onReady).not.toHaveBeenCalled();

    // The code cannot be fetched: the screen says so, as it does for a post that did not load.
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

    // Another try asks again, and waits in the loading frame.
    fetching.fails = false;
    fetching.hold();
    fireEvent.click(screen.getByTestId('post.retry'));
    await vi.waitFor(() => {
      expect(fetching.asked).toBe(2);
    });
    expectLoadingFrame();

    // The code arrives: the post is drawn.
    await act(async () => {
      fetching.settle();
      await Promise.resolve();
    });
    expect(await screen.findByTestId(STAND_IN)).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(onReady).toHaveBeenCalledTimes(1);
  });
});
