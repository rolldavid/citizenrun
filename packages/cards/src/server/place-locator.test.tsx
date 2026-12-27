import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocatedPlace } from '../art/locate-place.ts';
import { STATE_BOXES } from '../art/state-boxes.ts';
import { STATE_PATHS } from '../art/state-paths.ts';

const COLORS = {
  state: 'state',
  place: 'place',
  whole: [
    ['from', 0],
    ['to', 1],
  ],
  line: 'line',
  pin: 'pin',
  edge: 'edge',
} as const;
const FILLS = /(?:fill|stroke)="(?:state|place|line|pin|edge|url[^"]*)"/gu;
const frame = { state: 'CO', width: 1000, height: 755, islands: null };
const WHOLE: LocatedPlace = { ...frame, kind: 'whole' };
const AREA: LocatedPlace = {
  ...frame,
  kind: 'area',
  svg: 'M0 0L9 9L0 9Z',
  x: 100,
  y: 50,
  scale: 0.3,
};

// The shapes are held by the module, so each test takes a new one.
async function fresh() {
  vi.resetModules();
  const store = await import('../art/state-path-store.ts');
  return { ...store, ...(await import('../art/place-locator.tsx')) };
}
let art: Awaited<ReturnType<typeof fresh>>;
beforeEach(async () => {
  art = await fresh();
});

function markup(place: LocatedPlace): string {
  const { PlaceLocatorSvg } = art;
  return renderToStaticMarkup(
    <PlaceLocatorSvg
      place={place}
      width={100}
      height={100}
      colors={COLORS}
      fallback={<b>fallback</b>}
    />,
  );
}

describe('the picture of a place in its state', () => {
  it('draws what stands in its place until the shapes of the states are here', () => {
    expect(markup(WHOLE)).toBe('<b>fallback</b>');
    art.provideStatePaths(STATE_PATHS);
    expect(markup(WHOLE)).toContain(STATE_PATHS['CO']);
    expect(markup(WHOLE)).not.toContain('fallback');
  });

  it('fills the state for all of it, and parts the district from it otherwise', () => {
    art.provideStatePaths(STATE_PATHS);
    // All of the state is a drawing's gradient, corner to corner in its own units, and a little smaller.
    const whole = markup(WHOLE);
    const id = /<linearGradient id="([^"]+)"/u.exec(whole)?.[1] ?? 'none';
    expect(whole.match(FILLS)).toEqual([`fill="url(#${id})"`]);
    expect(whole).toContain('x2="1000" y2="755"');
    expect(whole).toContain('<g transform="translate(7 17.5) scale(0.086)">');
    const area = markup(AREA);
    expect(area.match(FILLS)).toEqual(['fill="state"', 'fill="place"']);
    // 100 by 75.5 in the middle of the box, and the district a tenth in and 50 units down.
    expect(area).toContain('<g transform="translate(0 12.3) scale(0.1)">');
    expect(area).toContain('<g transform="translate(10 17.3) scale(0.03)">');
    expect(markup({ ...frame, kind: 'point', x: 500, y: 400 }).match(FILLS)).toEqual([
      'fill="state"',
      'fill="edge"',
      'fill="pin"',
      'fill="edge"',
    ]);
  });

  it('draws the state alone, in its pale color, where the place in it is not known', () => {
    art.provideStatePaths(STATE_PATHS);
    expect(markup({ ...frame, kind: 'state' }).match(FILLS)).toEqual(['fill="state"']);
  });

  it('draws a line round small islands, and a wider one in the gradient of a whole state', () => {
    art.provideStatePaths(STATE_PATHS);
    const islands = markup({ ...AREA, islands: 'small' });
    expect(islands.match(FILLS)).toEqual(['fill="state"', 'stroke="line"', 'fill="place"']);
    // A hundredth of the box, and the state is that much smaller, so that the line is whole in it.
    expect(islands).toContain('stroke-width="12.1"');
    expect(islands).toContain('scale(0.0988)');
    const whole = markup({ ...WHOLE, islands: 'small' }).match(FILLS) ?? [];
    expect(whole).toHaveLength(2);
    expect(whole[1]).toBe(whole[0]?.replace('fill', 'stroke'));
    expect(markup(WHOLE)).not.toContain('stroke');
    // Twice as wide round the tiniest, whether the state is the place or stands with none.
    for (const kind of ['whole', 'state'] as const) {
      const widthOf = (size: 'small' | 'tiny'): number => {
        const drawn = markup({ ...frame, kind, islands: size });
        const scale = Number(/scale\(([\d.]+)\)/u.exec(drawn)?.[1]);
        return Number(/stroke-width="([\d.]+)"/u.exec(drawn)?.[1]) * scale;
      };
      expect(widthOf('small'), kind).toBeCloseTo(2, 1);
      expect(widthOf('tiny'), kind).toBeCloseTo(4, 1);
    }
  });

  it('is hidden from a screen reader', () => {
    art.provideStatePaths(STATE_PATHS);
    expect(markup(WHOLE)).toContain('aria-hidden="true"');
  });

  it('keeps the state and its pin whole in the box, with the tip on the place', () => {
    const boxes = [
      { x: 54, y: 200, width: 972, height: 536 },
      { x: 10, y: 20, width: 56, height: 56 },
      { x: 0, y: 0, width: 300, height: 700 },
    ];
    for (const [width, height] of [
      [1000, 420],
      [870, 1000],
      [1000, 1000],
    ] as const) {
      for (const [dx, dy] of [
        [0.5, 0.5],
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
        [0.5, 0],
        [0, 0.5],
      ] as const) {
        const place: LocatedPlace = {
          state: 'CO',
          width,
          height,
          islands: null,
          kind: 'point',
          x: dx * width,
          y: dy * height,
        };
        for (const box of boxes) {
          const { x, y, scale, pin } = art.layoutLocator(place, box);
          const label = `${String(width)}x${String(height)} ${String(dx)},${String(dy)} ${String(box.width)}`;
          if (pin === null) throw new Error('a small place has a pin');
          const spare = 0.01;
          expect(x, label).toBeGreaterThanOrEqual(box.x - spare);
          expect(y, label).toBeGreaterThanOrEqual(box.y - spare);
          expect(x + width * scale, label).toBeLessThanOrEqual(box.x + box.width + spare);
          expect(y + height * scale, label).toBeLessThanOrEqual(box.y + box.height + spare);
          expect(pin.x, label).toBeCloseTo(x + place.x * scale);
          expect(pin.y, label).toBeCloseTo(y + place.y * scale);
          const round = pin.head * 1.3;
          expect(pin.x - round, label).toBeGreaterThanOrEqual(box.x - spare);
          expect(pin.x + round, label).toBeLessThanOrEqual(box.x + box.width + spare);
          expect(pin.y - pin.head * 1.55 - round, label).toBeGreaterThanOrEqual(box.y - spare);
        }
      }
    }
  });
});

describe('the shapes of the states', () => {
  it('hold every state, the capital and the territories, each in its box', () => {
    const codes = Object.keys(STATE_BOXES);
    expect(codes).toHaveLength(56);
    expect(Object.keys(STATE_PATHS)).toEqual(codes);
    for (const code of ['AK', 'HI', 'DC', 'PR', 'GU', 'VI', 'AS', 'MP']) {
      expect(codes).toContain(code);
    }
    for (const code of codes) {
      const [west = 0, south = 0, east = 0, north = 0] = STATE_BOXES[code]?.bbox ?? [];
      expect(east, code).toBeGreaterThan(west);
      expect(north, code).toBeGreaterThan(south);
      expect(STATE_PATHS[code], code).toMatch(/^(?:M\d+ \d+l[-\d ]+z)+$/u);
    }
  });

  it('stay small', () => {
    const bytes = ['state-paths.ts', 'state-boxes.ts'].map((file) =>
      readFileSync(new URL(`../art/${file}`, import.meta.url)),
    );
    expect(Buffer.concat(bytes).length).toBeLessThan(40_000);
    expect(gzipSync(bytes[1] ?? '').length).toBeLessThan(2_500);
  });
});
