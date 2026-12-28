import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createElement, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import type { DistrictMapModel } from '@/lib/view-models/district-map';
import { renderWithProviders, setViewport } from '@/test/render';

import { PlaceMapCard } from './place-map-card';
import type { PlaceMapCardProps } from './place-map-card';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type Status = 'loading' | 'ready' | 'error' | 'unsupported';

/** What the stand-in for the map's code did, and the way to tell the card how its map stands. */
const live = vi.hoisted(() => ({
  asked: 0,
  started: 0,
  tell: (_status: string): void => undefined,
  focused: true,
  /** Whether the map's code is there, and the way to bring it later. */
  arrived: true,
  arrive: (): void => undefined,
  cornerTaken: false,
}));

vi.mock('@/lib/navigation', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useScreenFocused: (): boolean => live.focused,
}));
vi.mock('./explore-map-loader', () => {
  function DistrictMap(props: {
    testID: string;
    cornerTaken: boolean;
    onStateChange: (status: string) => void;
  }): ReactElement {
    const { testID, cornerTaken, onStateChange } = props;
    useEffect(() => {
      live.started += 1;
      live.tell = onStateChange;
    }, [onStateChange]);
    useEffect(() => {
      live.cornerTaken = cornerTaken;
    }, [cornerTaken]);
    return createElement('div', { 'data-testid': testID });
  }
  const parts = { DistrictMap };
  return {
    useExploreMapParts: (wanted: boolean): unknown => {
      const [, again] = useState(0);
      useEffect(() => {
        live.arrive = () => {
          live.arrived = true;
          again((times) => times + 1);
        };
      }, []);
      if (wanted) live.asked += 1;
      return wanted && live.arrived ? parts : null;
    },
  };
});

const PLACE: DistrictMapModel = {
  state: 'NC',
  officeTypeId: 'county-treasurer',
  district: {
    id: '019f4fa0-0000-7000-8000-000000000001',
    name: 'Fixture Wren County',
    level: 'county',
    geometryQuality: 'exact',
  } as DistrictMapModel['district'],
  outline: {
    svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z',
    bbox: [-8800000, 4200000, -8780000, 4220000],
  },
  style: { styleUrl: 'light', styleUrlDark: 'dark', sources: [] },
  onOpen: vi.fn<() => void>(),
};
/** The box of North Carolina, whose own lines come from the Census file. */
const ALL_OF_IT: DistrictMapModel['outline'] = {
  svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z',
  bbox: [-9387000, 4000000, -8390000, 4383000],
};
const ID = 'office.mini-map';

/** Where the card stands in the window, as the page measures it. */
let top = 0;

function draw(props: Partial<PlaceMapCardProps> = {}): void {
  cleanup();
  renderWithProviders(<PlaceMapCard map={PLACE} t={getI18n().t as never} testID={ID} {...props} />);
  act(() => {
    vi.advanceTimersByTime(300);
  });
}
function tell(status: Status): void {
  act(() => {
    live.tell(status);
  });
}

describe('PlaceMapCard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setViewport(390, 844);
    top = 0;
    live.asked = 0;
    live.started = 0;
    live.focused = true;
    live.arrived = true;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() =>
      DOMRect.fromRect({ x: 0, y: top, width: 358, height: 224 }),
    );
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('asks for the map once the card comes near the view, and starts it once', () => {
    // Two windows down the page.
    top = 1700;
    draw();
    expect(live.asked).toBe(0);
    expect(screen.queryByTestId(`${ID}-map`)).toBeNull();
    // Scrolled to within half a window of the view.
    top = 1200;
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByTestId(`${ID}-map`)).toBeTruthy();
    // Away again and back: the map that stands is not started again.
    top = -3000;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId(`${ID}-map`)).toBeTruthy();
    expect(live.started).toBe(1);
  });

  it('is the same button with the same credits from the first draw to the map, and after a failure', () => {
    live.arrived = false;
    draw();
    const card = screen.getByTestId(ID);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(3);
    const same = (): void => {
      expect(screen.getByTestId(ID)).toBe(card);
      expect(screen.getAllByRole('link')).toEqual(links);
      expect(screen.getByTestId(`${ID}-frame`).style.height).toBe('180px');
      expect(document.activeElement).toBe(card);
    };
    card.focus();
    same();
    // The map's code arrives, then the map stands, then it is given up.
    act(() => {
      live.arrive();
    });
    expect(screen.getByTestId(`${ID}-map`)).toBeTruthy();
    same();
    for (const status of ['loading', 'ready', 'error'] as const) {
      tell(status);
      same();
    }
    expect(screen.queryByTestId(`${ID}-map`)).toBeNull();
  });

  it('shows the state with the place in it: large until the map has drawn, then in its corner', () => {
    const still = (): HTMLElement | null =>
      screen.getByTestId(`${ID}-frame`).querySelector<HTMLElement>('svg');
    draw();
    expect(still()).toBeTruthy();
    expect(live.cornerTaken).toBe(true);
    tell('ready');
    expect(screen.getByTestId(`${ID}-inset`).querySelector('svg')).toBeTruthy();
    // Where the map cannot be drawn the large picture is what stands there.
    tell('unsupported');
    expect(screen.queryByTestId(`${ID}-map`)).toBeNull();
    expect(screen.queryByTestId(`${ID}-inset`)).toBeNull();
    expect(still()).toBeTruthy();
    // A place with no lines on file has the picture and its words, and opens nothing.
    draw({ map: { ...PLACE, outline: null, style: null, onOpen: null } });
    expect(live.started).toBe(1);
    expect(still()).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('Map data')).toBeNull();
  });

  it('has no small picture where that is not certain, or would say what the map says', () => {
    const approximate = { ...PLACE.district, geometryQuality: 'county_approx' } as const;
    for (const map of [
      { ...PLACE, district: approximate },
      { ...PLACE, state: 'CA' },
      { ...PLACE, officeTypeId: 'us-senate', outline: ALL_OF_IT },
    ]) {
      draw({ map });
      tell('ready');
      expect(screen.getByTestId(`${ID}-map`)).toBeTruthy();
      expect(screen.queryByTestId(`${ID}-inset`)).toBeNull();
      expect(live.cornerTaken).toBe(false);
    }
  });

  it('is one press that opens the place, and lets the map go when the screen is left', () => {
    draw();
    const card = screen.getByTestId(ID);
    expect(card.getAttribute('aria-label')).toBe(
      'Fixture Wren County. County. Show Fixture Wren County on the map',
    );
    fireEvent.click(card);
    expect(PLACE.onOpen).toHaveBeenCalledTimes(1);
    live.focused = false;
    draw();
    expect(screen.queryByTestId(`${ID}-map`)).toBeNull();
    expect(screen.getByTestId(`${ID}-frame`)).toBeTruthy();
  });
});
