import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createElement, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import type { DistrictMapModel } from '@/lib/view-models/district-map';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { mapStyle, size } from '@/ui/tokens';

import { resetMapCredit } from '../map/map-credit';
import { PlaceMapCard, PlaceMapCardLoading } from './place-map-card';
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

function draw(
  props: Partial<PlaceMapCardProps> = {},
  options: RenderWithProvidersOptions = {},
): void {
  cleanup();
  renderWithProviders(
    <PlaceMapCard map={PLACE} t={getI18n().t as never} testID={ID} {...props} />,
    options,
  );
  act(() => {
    vi.advanceTimersByTime(300);
  });
}
function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}
/** The words of the credit, as a person can press them. */
const links = (): HTMLElement[] => screen.queryAllByRole('link');
const reopen = (): HTMLElement | null => screen.queryByTestId(`${ID}-credit-open`);
/** Five seconds in view, the measure that answers a moment after the last of them, and the fade. */
const SEEN = 5001;
function untilFolded(): void {
  wait(SEEN);
  wait(motion.duration.fade);
}
function tell(status: Status): void {
  act(() => {
    live.tell(status);
  });
}

describe('PlaceMapCard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetMapCredit();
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

  it('is the same button from the first draw to the map, and after a failure', () => {
    live.arrived = false;
    draw();
    const card = screen.getByTestId(ID);
    const same = (): void => {
      expect(screen.getByTestId(ID)).toBe(card);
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
    expect(links()).toHaveLength(0);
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

  it('credits the streets on the map while they are drawn, and never the still picture', () => {
    draw();
    // Loading: our own outline alone.
    expect(links()).toHaveLength(0);
    tell('ready');
    expect(links().map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['© OpenMapTiles', 'https://openmaptiles.org/'],
      ['© OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
    ]);
    expect(reopen()).toBeNull();
    // In the lower right corner of the picture, away from the state's own in the upper one.
    const corner = screen.getByTestId(`${ID}-credit`).parentElement?.parentElement;
    expect(corner?.style).toMatchObject({
      position: 'absolute',
      top: '0px',
      height: screen.getByTestId(`${ID}-frame`).style.height,
      alignItems: 'flex-end',
      justifyContent: 'flex-end',
    });
    for (const status of ['error', 'unsupported'] as const) {
      draw();
      tell('ready');
      expect(links()).toHaveLength(2);
      tell(status);
      wait(6000);
      expect(screen.queryByTestId(`${ID}-credit`)).toBeNull();
    }
    // Offline there is no style, and so no map.
    draw({ map: { ...PLACE, style: null } });
    wait(6000);
    expect(screen.queryByTestId(`${ID}-credit`)).toBeNull();
  });

  it('a press on the credit never opens the map, and each link is a full target inside the map', () => {
    vi.mocked(PLACE.onOpen)?.mockClear();
    draw();
    tell('ready');
    const card = screen.getByTestId(ID);
    const credit = screen.getByTestId(`${ID}-credit`);
    expect(card.contains(credit)).toBe(false);
    // The card is met first, then its credit.
    expect(card.compareDocumentPosition(credit) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    fireEvent.click(credit);
    for (const link of links()) {
      fireEvent.click(link);
      const reach = link.firstElementChild as HTMLElement;
      const [over, under] = [reach.style.top, reach.style.bottom].map((side) => -parseFloat(side));
      expect((over ?? 0) + (under ?? 0) + 16).toBe(size.target);
      expect(under).toBeLessThanOrEqual(mapStyle.controlInset + 4);
    }
    untilFolded();
    fireEvent.click(reopen() as HTMLElement);
    expect(PLACE.onOpen).not.toHaveBeenCalled();
  });

  it('folds the credit after five seconds in view, and a press on what is left shows it again', () => {
    draw();
    tell('ready');
    wait(4900);
    expect(links()).toHaveLength(2);
    expect(reopen()).toBeNull();
    wait(SEEN - 4900);
    wait(motion.duration.fade);
    expect(links()).toHaveLength(0);
    const button = reopen();
    expect(button?.getAttribute('aria-label')).toBe('Map credits');
    expect(screen.getByTestId(ID).contains(button)).toBe(false);
    fireEvent.click(button as HTMLElement);
    wait(motion.duration.sheet);
    // The two names and nothing else.
    expect(screen.getByTestId(`${ID}-credit-sheet`).textContent).toBe(
      '© OpenMapTiles© OpenStreetMap',
    );
    expect(links()).toHaveLength(2);
  });

  it('counts only the time the credit is seen', () => {
    // Near the view, so the map is drawn, and its lower edge still under the window's.
    top = 800;
    draw();
    tell('ready');
    wait(20_000);
    expect(links()).toHaveLength(2);
    // Two seconds in view, then above the window, then in view again for the rest.
    top = 100;
    wait(2000);
    top = -100;
    wait(20_000);
    expect(links()).toHaveLength(2);
    top = 100;
    // The page is in the background.
    const state = vi.spyOn(AppState, 'currentState', 'get').mockReturnValue('background');
    wait(20_000);
    expect(links()).toHaveLength(2);
    state.mockRestore();
    wait(2750);
    expect(links()).toHaveLength(2);
    wait(250);
    wait(motion.duration.fade);
    expect(links()).toHaveLength(0);
    expect(reopen()).toBeTruthy();
  });

  it('stays while the keyboard is in the credit or a pointer is on it', () => {
    draw();
    tell('ready');
    const first = links()[0];
    if (first === undefined) throw new Error('the map has no credit');
    act(() => {
      first.focus();
    });
    wait(20_000);
    expect(document.activeElement).toBe(first);
    act(() => {
      first.blur();
    });
    const credit = screen.getByTestId(`${ID}-credit`);
    fireEvent.pointerOver(credit, { pointerType: 'mouse' });
    wait(20_000);
    expect(links()).toHaveLength(2);
    fireEvent.pointerOut(credit, { pointerType: 'mouse' });
    untilFolded();
    expect(links()).toHaveLength(0);
  });

  it('folds with nothing moving, under reduced motion too', () => {
    for (const reducedMotion of [false, true]) {
      resetMapCredit();
      draw({}, { reducedMotion });
      tell('ready');
      const fading = screen.getByTestId(`${ID}-credit`).parentElement;
      wait(SEEN);
      for (let part = fading; part !== null; part = part.parentElement) {
        expect(part.style.transform).toBe('');
      }
      expect(links()).toHaveLength(2);
      wait(motion.duration.fade);
      expect(links()).toHaveLength(0);
      expect(reopen()).toBeTruthy();
    }
  });

  it('nothing stands under the card, and its room while it loads is as high as the card', () => {
    draw();
    const card = screen.getByTestId(ID);
    const inFlow = (): Element[] =>
      [...(card.parentElement?.children ?? [])].filter(
        (part) => (part as HTMLElement).style.position !== 'absolute',
      );
    expect(inFlow()).toEqual([card]);
    tell('ready');
    expect(inFlow()).toEqual([card]);
    for (const [textScale, words] of [
      [1, size.target],
      // A line of 18 at 130 %, and the room over and under it.
      [1.3, 18 * 1.3 + 24],
    ] as const) {
      cleanup();
      renderWithProviders(<PlaceMapCardLoading testID="fixture.loading" />, { textScale });
      const waiting = screen.getByTestId('fixture.loading');
      expect(waiting.children).toHaveLength(1);
      const block = [...waiting.querySelectorAll<HTMLElement>('*')].find(
        (part) => part.style.height !== '',
      );
      expect(parseFloat(block?.style.height ?? '')).toBeCloseTo(size.mapCard + words, 3);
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
