import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { loadOnDemandPages } from '@/conventions/testing/render-registry';
import { SCREEN_FIXTURES } from '@/features/dev/screen-fixtures';
import { loadExploreMapParts } from '@/features/explore';
import { renderWithProviders, setViewport } from '@/test/render';
import { loadGestureParts } from '@/ui/components/gesture-parts-loader';

import { STORE_SHOTS } from '../../../store/shots';
import type { StoreShotId } from '../../../store/shots';

import { FixtureView } from './screens/fixture-screen';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web.
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

/** The id each shot's screen carries on its outermost element. */
const ROOT_IDS: Readonly<Record<StoreShotId, string>> = {
  home: 'explore.screen',
  office: 'office.screen',
  exploreMap: 'explore.screen',
  runPlan: 'run.sheet',
  campaigns: 'campaigns.screen',
  thread: 'messages.thread-screen',
};

beforeAll(async () => {
  // The chunks the screens load on demand, loaded first so none is still loading when a test ends.
  await loadGestureParts();
  await loadExploreMapParts();
  await loadOnDemandPages();
});

afterEach(() => {
  cleanup();
});

describe('store shots', () => {
  it('every shot resolves to a registered fixture', () => {
    for (const shot of STORE_SHOTS) {
      expect(SCREEN_FIXTURES[shot.screen]?.fixtures, shot.id).toContain(shot.fixture);
    }
  });

  it.each(STORE_SHOTS)('$id renders', async ({ id, screen, fixture }) => {
    setViewport(430, 932);
    const view = renderWithProviders(<FixtureView screen={screen} fixture={fixture} />);
    expect(await view.findByTestId(ROOT_IDS[id])).toBeTruthy();
  });
});
