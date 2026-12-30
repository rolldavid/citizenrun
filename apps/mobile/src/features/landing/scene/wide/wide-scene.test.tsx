import { screen } from '@testing-library/react';
import type { JSX } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { lights } from '@/platform/lights';
import type { LightMap } from '@/platform/lights';
import { renderWithProviders } from '@/test/render';

import { stageIn } from '../../components/stage';
import type { LandingOpen } from '../../view-models/landing.types';

import type { WideFrame } from './frame';
import { widePlanOf } from './plan';
import { WideScene } from './wide-scene';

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

const ALL: LandingOpen = { dms: true, rooms: true, activity: true };
const STAGE = stageIn(1440, 900);
const LINE = { y: 247, width: 560, height: 72 };

function Page({ open, onLost }: { open: LandingOpen; onLost: () => void }): JSX.Element | null {
  const offset = useSharedValue(0);
  const frame = useSharedValue<WideFrame | null>(null);
  const resting = useSharedValue(true);
  if (STAGE === null) return null;
  return (
    <WideScene
      plan={widePlanOf(open)}
      stage={STAGE}
      line={LINE}
      open={open}
      offset={offset}
      frame={frame}
      rest={{ resting, wakeRef: { current: () => undefined } }}
      pointerRef={{ current: { x: 0, y: 0 } }}
      office={null}
      onLost={onLost}
      onShown={() => undefined}
    />
  );
}

function openMap(map: LightMap | null): { onLost: () => void; asked: ReturnType<typeof vi.fn> } {
  const asked = vi.fn(() => map);
  vi.spyOn(lights, 'open').mockImplementation(asked);
  return { onLost: vi.fn(), asked };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('WideScene', () => {
  it('says so where this browser draws no map of light', () => {
    const { onLost } = openMap(null);
    renderWithProviders(<Page open={ALL} onLost={onLost} />);
    expect(onLost).toHaveBeenCalledOnce();
  });

  it('draws the map in the window and lets it go with the page', () => {
    const map = { resize: vi.fn(), draw: vi.fn(), close: vi.fn() };
    const { onLost } = openMap(map);
    const { unmount } = renderWithProviders(<Page open={ALL} onLost={onLost} />);
    expect(map.resize).toHaveBeenCalledWith(1440, 900);
    expect(map.draw).toHaveBeenCalledWith(
      expect.objectContaining({
        quiet: { x: 350, y: 451, halfWidth: 250, halfHeight: 22, easeX: 140, easeY: 100 },
        quietShare: 1,
      }),
    );
    unmount();
    expect(map.close).toHaveBeenCalledOnce();
    expect(onLost).not.toHaveBeenCalled();
  });

  it('is a picture: hidden from readers, with nothing to reach', () => {
    const { onLost } = openMap({ resize: vi.fn(), draw: vi.fn(), close: vi.fn() });
    renderWithProviders(<Page open={ALL} onLost={onLost} />);
    for (const name of screen.getAllByText('School Board, District 3')) {
      expect(name.closest('[aria-hidden="true"]')).not.toBeNull();
    }
    expect(screen.queryAllByRole('button', { hidden: true })).toHaveLength(0);
    expect(screen.queryAllByRole('link', { hidden: true })).toHaveLength(0);
  });

  it('shows no picture of what is closed', () => {
    const { onLost } = openMap({ resize: vi.fn(), draw: vi.fn(), close: vi.fn() });
    renderWithProviders(
      <Page open={{ dms: false, rooms: false, activity: false }} onLost={onLost} />,
    );
    for (const word of ['Discuss', 'Morgan Vale', 'Neighbors for Cedar Bend', 'Chats', 'now']) {
      expect(screen.queryByText(word)).toBeNull();
    }
  });
});
