import { act, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';

import { AuthHeroBand } from './auth-hero';
import type { BandTile } from './auth-layout';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

// The offices say the kind of tile they were given, and pass on the size a case measures.
const measured = vi.hoisted(() => {
  const state: { say: (scale: number) => void } = { say: () => undefined };
  return state;
});
vi.mock('./hero-offices', () => ({
  HeroOffices: ({
    tile,
    offices,
    onScale,
  }: {
    tile: BandTile;
    offices: readonly unknown[] | null;
    onScale: (scale: number) => void;
  }): JSX.Element => {
    measured.say = onScale;
    return <p data-testid="auth.fake">{`${tile.kind} ${String(offices?.length ?? 'none')}`}</p>;
  },
}));

/** Tells the band's free room its size, as a browser does. */
class RoomObserver {
  readonly #told: ResizeObserverCallback;
  constructor(told: ResizeObserverCallback) {
    this.#told = told;
  }
  observe(target: Element): void {
    this.#told([{ target } as ResizeObserverEntry], this);
  }
  unobserve(): void {
    return undefined;
  }
  disconnect(): void {
    return undefined;
  }
}

describe('the band over sign-in', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', RoomObserver);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(312);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(240);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows the drawings alone once its offices are measured in larger letters', async () => {
    setViewport(360, 740);
    renderWithProviders(<AuthHeroBand offices={[]} onRoom={vi.fn()} />);
    const said = async (): Promise<string> => (await screen.findByTestId('auth.fake')).textContent;
    expect(await said()).toBe('plate 0');
    act(() => {
      measured.say(1);
    });
    expect(await said()).toBe('plate 0');
    act(() => {
      measured.say(1.3);
    });
    expect(await said()).toBe('drawing 0');
  });
});
