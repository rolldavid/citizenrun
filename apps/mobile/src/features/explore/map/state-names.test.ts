import { expression, latest } from '@maplibre/maplibre-gl-style-spec';
import type { Feature } from '@maplibre/maplibre-gl-style-spec';
import { createI18n, mapThemeTokens } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { CAPITAL_ADVANCES, STATE_POINTS } from './__fixtures__/state-points.fixtures';
import { REGION_ZOOM } from './country';
import { SMALL_STATES } from './country-states';
import { numberDiscSizeExpression, numberPaddingExpression, numberTextLayout } from './expressions';
import {
  FAR_BELOW,
  FAR_MOVES,
  NAMED_NUMBERS,
  NAMES_ALONE_FROM,
  NEAR_MOVES,
  NO_FAR_NUMBER,
  SEA_NAME,
  STATE_NAME_ZOOMS,
} from './state-names';

// The outlines the share cards draw a district in, from the Census Bureau's shore lines. They are read
// as text: the cards package gives them to its own drawings only.
const ART = import.meta.glob('../../../../../../packages/cards/src/art/state-{paths,boxes}.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const textOf = (file: string): string =>
  String(Object.entries(ART).find(([key]) => key.endsWith(file))?.[1]);

type Point = readonly [x: number, y: number];
type Rect = readonly [left: number, top: number, right: number, bottom: number];

const EARTH_M = 6378137;
const toMetres = ([lng, lat]: Point): Point => [
  (EARTH_M * lng * Math.PI) / 180,
  -EARTH_M * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)),
];

/** Each state's rings in Web Mercator metres, y down. */
const SHAPES = new Map(
  [...textOf('state-paths.ts').matchAll(/^ {2}([A-Z]{2}):\s*'([^']+)'/gm)].map(([, code, path]) => {
    const box = new RegExp(`\\b${String(code)}: \\{\\s*bbox: \\[([^\\]]+)\\]`).exec(
      textOf('state-boxes.ts'),
    );
    const [minX = 0, minY = 0, maxX = 0, maxY = 0] = (box?.[1] ?? '').split(',').map(Number);
    const unit = Math.max(maxX - minX, maxY - minY) / 1000;
    const rings = String(path)
      .split('M')
      .slice(1)
      .map((part) => {
        const numbers = [...part.matchAll(/-?\d+/g)].map(Number);
        let [x, y] = [0, 0];
        return Array.from({ length: numbers.length / 2 }, (_, i): Point => {
          x += numbers[i * 2] ?? 0;
          y += numbers[i * 2 + 1] ?? 0;
          return [minX + x * unit, y * unit - maxY];
        });
      });
    return [String(code), rings] as const;
  }),
);

/** Points of the screen for one metre of the projection. */
const scaleAt = (zoom: number): number => (512 * 2 ** zoom) / (2 * Math.PI * EARTH_M);

/** How far inside the state a place is, in points of the screen from its own point; under 0 outside. */
function roomAt(code: string, zoom: number, [dx, dy]: Point): number {
  const scale = scaleAt(zoom);
  const [px, py] = toMetres(STATE_POINTS[code] ?? [0, 0]);
  let within = false;
  let nearest = Infinity;
  for (const ring of SHAPES.get(code) ?? []) {
    let from = ring.at(-1) ?? [0, 0];
    for (const to of ring) {
      const [ax, ay] = [(from[0] - px) * scale - dx, (from[1] - py) * scale - dy];
      const [bx, by] = [(to[0] - px) * scale - dx, (to[1] - py) * scale - dy];
      if (ay > 0 !== by > 0 && ax + (ay / (ay - by)) * (bx - ax) > 0) within = !within;
      const length = (bx - ax) ** 2 + (by - ay) ** 2;
      const share =
        length === 0 ? 0 : Math.min(1, Math.max(0, -(ax * (bx - ax) + ay * (by - ay)) / length));
      nearest = Math.min(nearest, Math.hypot(ax + share * (bx - ax), ay + share * (by - ay)));
      from = to;
    }
  }
  return within ? nearest : -nearest;
}

/** The least room of a box of letters: its edge is looked at every two points. */
function roomOfRect(code: string, zoom: number, [left, top, right, bottom]: Rect): number {
  const edge: Point[] = [];
  const across = Math.ceil((right - left) / 2);
  for (let i = 0; i <= across; i += 1) {
    const x = left + ((right - left) * i) / across;
    edge.push([x, top], [x, (top + bottom) / 2], [x, bottom]);
  }
  return Math.min(...edge.map((at) => roomAt(code, zoom, at)));
}

const { dims } = mapThemeTokens('light');
const n = ['get', 'count'];
const LAYOUT = {
  ...numberTextLayout(['to-string', n], n, '#000000', dims),
  'icon-size': numberDiscSizeExpression(n, dims),
  'icon-padding': numberPaddingExpression(n, dims),
};

function read(key: keyof typeof latest.layout_symbol, zoom: number, code: string): unknown {
  const parsed = expression.createExpression(
    LAYOUT[key as keyof typeof LAYOUT],
    'test',
    latest.layout_symbol[key] as never,
  );
  if (parsed.result !== 'success') throw new Error(parsed.value.map(String).join());
  // From 1,000 on the disc is the largest one.
  const properties = { cluster: true, kind: 'state', st: code, name: nameOf(code), count: 5000 };
  return parsed.value.evaluate({ zoom }, { type: 1, properties } as unknown as Feature);
}

const i18n = createI18n();
const nameOf = (code: string): string =>
  i18n.getResource('en', 'common', `state.${code.toLowerCase()}`) as string;
/** The library's own units: an image of 36 with a dot of 24, and letters of 24 on lines set from their middle. */
const DOT_RADIUS = 12;
const IMAGE_HALF = 18;
const LETTER = 24;
const CAPITAL_HEIGHT = 0.714;
const SECOND_LINE_UNDER = 9.5;
/** What the library's box of a text has beside its letters. */
const TEXT_PADDING = 2;

const widthOf = (words: string): number =>
  Array.from(words).reduce(
    (sum, letter) =>
      sum + ((CAPITAL_ADVANCES[letter] ?? LETTER) / LETTER + dims.labelStateTracking),
    0,
  ) * dims.labelStateSize;
const capitals = (dims.labelStateSize * CAPITAL_HEIGHT) / 2;

/** What the layer draws for a state in a tile of this zoom, round the state's own point. */
function drawn(zoom: 3 | 4, code: string) {
  const size = Number(read('icon-size', zoom, code));
  const [iconX, iconY] = read('icon-offset', zoom, code) as [number, number];
  const [, textY] = read('text-offset', zoom, code) as [number, number];
  const named = String(read('text-field', zoom, code)).includes('\n');
  const middle: Point = [iconX * size, iconY * size];
  // Both map libraries measure the image at its size one zoom further in.
  const boxed = Number(read('icon-size', zoom + 1, code));
  const { values } = read('icon-padding', zoom, code) as { values: number[] };
  const half = IMAGE_HALF * boxed + (values[0] ?? 0);
  const box: Rect = [
    iconX * boxed - half,
    iconY * boxed - half,
    iconX * boxed + half,
    iconY * boxed + half,
  ];
  const wide = widthOf(nameOf(code).toUpperCase()) / 2;
  const line = textY * dims.labelSize + SECOND_LINE_UNDER;
  const letters: Rect = [middle[0] - wide, line - capitals, middle[0] + wide, line + capitals];
  const under = Number(read('text-line-height', zoom, code)) * dims.labelStateSize;
  const text: Rect = [
    letters[0] - TEXT_PADDING,
    middle[1] - under / 2,
    letters[2] + TEXT_PADDING,
    line + under / 2 + TEXT_PADDING,
  ];
  return {
    middle,
    radius: DOT_RADIUS * size + dims.bubbleKeyline,
    named,
    letters,
    boxes: named ? [box, text] : [box],
  };
}

const LOWER_48 = [...SHAPES.keys()].filter(
  (code) => !['AK', 'AS', 'GU', 'HI', 'MP', 'PR', 'VI'].includes(code),
);
const namedAt = (zoom: 3 | 4): string[] =>
  [...NAMED_NUMBERS[zoom].usual, ...Object.keys(NAMED_NUMBERS[zoom].moved)].sort();
/** A tile is laid out once for its whole zoom, and drawn a little larger all through it. */
const THROUGH = [0, 0.25, 0.5, 0.75, 0.99];

/** The library's own distance of two lines of a name, in letters. */
const NAME_LINE = 1.2;
/** A name's letters keep this much of every border clear, and the disc with its keyline lies inside. */
const CLEAR = 1.9;

/** The least room of the name alone on the state's point, in as many lines as the layer gives it. */
function roomAlone(code: string, zoom: number): number {
  const lines: string[] = [];
  for (const word of nameOf(code).toUpperCase().split(' ')) {
    const longer = [lines.at(-1), word].filter((part) => part !== undefined).join(' ');
    if (widthOf(longer) <= dims.labelMaxWidthEms * dims.labelStateSize) lines.pop();
    lines.push(widthOf(longer) <= dims.labelMaxWidthEms * dims.labelStateSize ? longer : word);
  }
  const wide = Math.max(...lines.map(widthOf)) / 2;
  const high = ((lines.length - 1) * NAME_LINE * dims.labelStateSize) / 2 + capitals;
  return roomOfRect(code, zoom, [-wide, -high, wide, high]);
}

describe('the table of the states', () => {
  it('was measured with these sizes: with another one it has to be measured again', () => {
    expect({
      name: [dims.labelStateSize, dims.labelStateTracking, dims.labelMaxWidthEms],
      number: [dims.labelSize, dims.nameUnderNumber, dims.numberRise],
      disc: [dims.bubbleRadius3, dims.bubbleRadius4, dims.bubbleKeyline, dims.numberGap],
    }).toEqual({ name: [13, 0.08, 8], number: [12, 25, 10], disc: [14, 17, 1, 2] });
  });

  it('knows the shape and the point of every state', () => {
    expect(LOWER_48).toHaveLength(49); // with the District of Columbia
    for (const code of LOWER_48) expect(roomAt(code, 5, [0, 0]), code).toBeGreaterThan(0);
  });

  it.each([3, 4] as const)(
    'at zoom %i a name and its number lie wholly inside the state',
    (zoom) => {
      expect(namedAt(zoom)).toHaveLength(zoom === 3 ? 7 : 30);
      for (const code of namedAt(zoom)) {
        const { middle, radius, letters, named } = drawn(zoom, code);
        expect(named, code).toBe(true);
        for (const step of THROUGH) {
          const at = `${code} at ${String(zoom + step)}`;
          expect(roomAt(code, zoom + step, middle), at).toBeGreaterThan(radius);
          expect(roomOfRect(code, zoom + step, letters), at).toBeGreaterThan(CLEAR);
        }
        // The name stands clear under the disc.
        expect(letters[1] - middle[1] - radius, code).toBeGreaterThan(CLEAR);
      }
    },
  );

  it.each([
    [3, ['CT', 'MD', 'NH']],
    [4, ['CT', 'DC', 'DE', 'MD', 'NH', 'RI']],
  ] as const)(
    'at zoom %i every number stands clear of the others and of their names, but those of %j',
    (zoom, waiting) => {
      const shown = LOWER_48.filter(
        (code) =>
          !waiting.some((each) => each === code) &&
          (zoom >= FAR_BELOW || !NO_FAR_NUMBER.includes(code)),
      ).map((code) => ({
        code,
        at: toMetres(STATE_POINTS[code] ?? [0, 0]),
        boxes: drawn(zoom, code).boxes,
      }));
      const touching = THROUGH.flatMap((step) => {
        const scale = scaleAt(zoom + step);
        return shown.flatMap((one, index) =>
          shown
            .slice(0, index)
            .filter((other) => {
              const right = (other.at[0] - one.at[0]) * scale;
              const down = (other.at[1] - one.at[1]) * scale;
              return one.boxes.some((a) =>
                other.boxes.some(
                  (b) =>
                    a[0] < b[2] + right &&
                    b[0] + right < a[2] &&
                    a[1] < b[3] + down &&
                    b[1] + down < a[3],
                ),
              );
            })
            .map((other) => `${one.code} and ${other.code} at ${String(zoom + step)}`),
        );
      });
      expect(touching).toEqual([]);
    },
  );

  it('where a region of small states is shown each has its number, but the District in Maryland’s', () => {
    const scale = scaleAt(REGION_ZOOM);
    const near = LOWER_48.filter((code) => code !== 'DC').map((code) => {
      const [x, y] = toMetres(STATE_POINTS[code] ?? [0, 0]);
      const boxes = drawn(4, code).boxes.map(([left, top, right, bottom]): Rect => [
        left + x * scale,
        top + y * scale,
        right + x * scale,
        bottom + y * scale,
      ]);
      return { code, boxes };
    });
    const touch = (a: Rect, b: Rect): boolean =>
      a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    for (const code of SMALL_STATES.flat().filter((each) => each !== 'DC')) {
      const own = near.find((each) => each.code === code)?.boxes ?? [];
      const beside = near.filter(
        (each) =>
          each.code !== code && each.boxes.some((box) => own.some((mine) => touch(mine, box))),
      );
      expect(
        beside.map((each) => each.code),
        code,
      ).toEqual([]);
    }
  });

  it('a number that moves for the next one keeps its middle well inside its own state', () => {
    for (const code of Object.keys(NEAR_MOVES)) {
      expect(roomAt(code, REGION_ZOOM, drawn(4, code).middle), code).toBeGreaterThan(6);
    }
    for (const code of Object.keys(FAR_MOVES)) {
      expect(roomAt(code, 3, drawn(3, code).middle), code).toBeGreaterThan(6);
    }
  });

  it('a name alone lies inside the state from the zoom it is shown at', () => {
    for (const code of [...LOWER_48, 'AK']) {
      const from = STATE_NAME_ZOOMS.find(([codes]) => codes.includes(code))?.[1];
      // Never shown.
      if (code === 'DC') continue;
      expect(roomAlone(code, from ?? NAMES_ALONE_FROM), code).toBeGreaterThan(CLEAR);
    }
  });

  it('the name over the sea lies on no island', () => {
    const { state, from, to, south } = SEA_NAME;
    const wide = widthOf(nameOf(state).toUpperCase()) / 2;
    for (let zoom: number = from; zoom < to; zoom += 0.25) {
      // As the layer moves it: twice as far with each zoom.
      const way = (2 ** (zoom - from) - 1) / (2 ** (to - from) - 1);
      const down = south[0] + (south[1] - south[0]) * way;
      for (const x of [-wide, -wide / 2, 0, wide / 2, wide]) {
        for (const y of [down - capitals, down + capitals]) {
          expect(roomAt(state, zoom, [x, y]), String(zoom)).toBeLessThan(-CLEAR);
        }
      }
    }
  });
});
