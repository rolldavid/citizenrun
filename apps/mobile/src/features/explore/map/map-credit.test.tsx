import { blend, contrastRatio } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, level, mapStyle, opacity } from '@/ui/tokens';

import { MapCredit, resetMapCredit, useMapCreditSize } from './map-credit';
import type { MapCreditProps } from './map-credit';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const ID = 'fixture.credit';
/** Five seconds, and the measure that answers a moment after the last of them. */
const SEEN = 5001;
const links = (): HTMLElement[] => screen.queryAllByRole('link');
const button = (): HTMLElement | null => screen.queryByTestId(`${ID}-open`);
function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}
function draw(props: Partial<MapCreditProps> = {}, options: RenderWithProvidersOptions = {}) {
  cleanup();
  return renderWithProviders(<MapCredit testID={ID} {...props} />, options);
}
/** A color as the page writes it back. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

describe('MapCredit', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetMapCredit();
    setViewport(390, 844);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() =>
      DOMRect.fromRect({ x: 0, y: 100, width: 230, height: 24 }),
    );
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is the two names and nothing else', () => {
    draw();
    expect(screen.getByTestId(ID).textContent).toBe('© OpenMapTiles© OpenStreetMap');
    expect(links().map((link) => link.getAttribute('aria-label'))).toEqual([
      '© OpenMapTiles, opens in your browser',
      '© OpenStreetMap, opens in your browser',
    ]);
  });

  it('folds at the first touch of the map, and only at the first', () => {
    const view = draw();
    wait(1000);
    view.rerender(<MapCredit testID={ID} touched={true} />);
    wait(motion.duration.fade);
    expect(links()).toHaveLength(0);
    expect(button()).toBeTruthy();
    // It had not had its time: the next map of the visit shows the words again.
    draw();
    expect(links()).toHaveLength(2);
  });

  it('starts folded on every later map once it has had its time in a visit', () => {
    draw();
    wait(SEEN);
    wait(motion.duration.fade);
    expect(button()).toBeTruthy();
    draw();
    expect(links()).toHaveLength(0);
    expect(button()).toBeTruthy();
    // Nothing is kept past the visit.
    resetMapCredit();
    draw();
    expect(links()).toHaveLength(2);
  });

  it('a map keeps the room of the words for as long as it stands, and later maps that of the button', () => {
    function Room({ room }: { room: number | null }) {
      return <span data-testid="fixture.room">{JSON.stringify(useMapCreditSize(room))}</span>;
    }
    const sizeIn = (room: number | null): unknown => {
      cleanup();
      renderWithProviders(<Room room={room} />);
      return JSON.parse(screen.getByTestId('fixture.room').textContent);
    };
    expect(sizeIn(null)).toEqual({ width: mapStyle.creditWidth, height: 24 });
    expect(sizeIn(366)).toEqual({ width: mapStyle.creditWidth, height: 24 });
    // Two lines where they do not fit beside each other: 14 between them.
    expect(sizeIn(172)).toEqual({ width: 172, height: 54 });
    draw();
    wait(SEEN);
    expect(sizeIn(366)).toEqual({ width: 24, height: 24 });
  });

  it('is as quiet as it may be: no edge, no shadow, and no underline until it is pointed at', () => {
    for (const theme of ['light', 'dark'] as const) {
      resetMapCredit();
      draw({}, { theme });
      const words = screen.getByTestId(ID);
      expect(words.style.backgroundColor).toBe(written(color[theme].mapLand));
      expect(words.style.boxShadow).toBe('');
      expect(words.style.borderWidth).toBe('');
      const [first] = links();
      if (first === undefined) throw new Error('there is no link');
      const underlined = (): boolean =>
        [...first.querySelectorAll<HTMLElement>('*')].some(
          (part) => part.style.textDecorationLine === 'underline',
        );
      expect(underlined()).toBe(false);
      act(() => {
        first.focus();
      });
      expect(underlined()).toBe(true);
      act(() => {
        first.blur();
      });
      expect(underlined()).toBe(false);
      wait(SEEN);
      wait(motion.duration.fade);
      const mark = button()?.querySelector('svg')?.parentElement?.parentElement;
      expect(mark?.style.backgroundColor).toBe('');
      expect(mark?.style.boxShadow).toBe('');
    }
  });

  it('the words reach 4.5:1 on their ground, and the button 3:1 on whatever area it stands', () => {
    const round = (value: number): number => Math.round(value * 100) / 100;
    const words = {
      light: contrastRatio(color.light.textSecondary, color.light.mapLand),
      dark: contrastRatio(color.dark.rule, color.dark.mapLand),
    };
    expect([round(words.light), round(words.dark)]).toEqual([6.19, 4.64]);
    // One step quieter is under it in the light theme.
    expect(contrastRatio(color.light.rule, color.light.mapLand)).toBeLessThan(4.5);
    const marks = (['light', 'dark'] as const).map((theme) => {
      const { brand, rule, textSecondary, mapLand, mapPark, mapWater, mapRoad } = color[theme];
      const plain = [mapLand, mapPark, mapWater, mapRoad];
      const tinted = plain.map((on) => blend(brand, opacity.mapTint, on));
      const filled = Object.values(level).flatMap((each) =>
        theme === 'dark'
          ? [each.fillDark, each.fillStrongDark]
          : [each.fillLight, each.fillStrongLight],
      );
      const least = (mark: string): number =>
        round(Math.min(...[...plain, ...tinted, ...filled].map((on) => contrastRatio(mark, on))));
      expect(least(textSecondary), theme).toBeGreaterThanOrEqual(3);
      // One step quieter is under it on a district's color.
      expect(least(rule), theme).toBeLessThan(3);
      return least(textSecondary);
    });
    expect(marks).toEqual([3.58, 3.7]);
  });

  it('a press on the button opens the two names', () => {
    draw({ touched: true });
    // Touched before it came: it still has its time.
    expect(links()).toHaveLength(2);
    wait(SEEN);
    wait(motion.duration.fade);
    fireEvent.click(button() as HTMLElement);
    wait(motion.duration.sheet);
    expect(links().map((link) => link.getAttribute('href'))).toEqual([
      'https://openmaptiles.org/',
      'https://www.openstreetmap.org/copyright',
    ]);
  });
});
