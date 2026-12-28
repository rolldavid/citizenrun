import { slideStickerLine, slideTones } from '@citizenrun/shared/slide';
import type { SlideFontId, SlideStickerId } from '@citizenrun/shared/slide';
import { round1 } from '../canvas.ts';
import { linesWithin, slideLineStep } from './lines.ts';
import { measureSlideText, slideCapHeight } from './measure.ts';

// The stickers of a slide as shapes: paths and words, back to front, in units of the slide's canvas
// round the sticker's centre. Every painter draws these and nothing else, so the preview and the
// posted image are the same on every platform. A drawing that says something sets the words it is
// given, in whatever language they are.

export type StickerPart =
  | { kind: 'path'; d: string; fill: string; stroke?: string; strokeWidth?: number }
  | {
      kind: 'text';
      text: string;
      x: number;
      baseline: number;
      font: SlideFontId;
      size: number;
      color: string;
    };

export type StickerShapes = { width: number; height: number; parts: readonly StickerPart[] };

type Point = readonly [x: number, y: number];

const { white, ink, sun, coral, cobalt, violet, green, plum } = slideTones;

/** The white edge round a drawing, which parts it from any picture. */
const EDGE = 9;
/** The faint line outside that edge. */
const LINE = 2;
/** The widest line of words on a sticker; longer ones take another line. */
const WORDS_WIDE = 700;
/** The side of an emoji's square, and the size of its glyph in it. */
const EMOJI = { side: 250, size: 200, drop: 0.36 } as const;

const at = (value: number): string => String(round1(value));

/** A closed outline through points, with each corner cut round: one radius, or one for each. */
function rounded(points: readonly Point[], radii: number | readonly number[]): string {
  const pieces = points.map(([x, y], index) => {
    const [px, py] = points[(index + points.length - 1) % points.length] ?? [x, y];
    const [nx, ny] = points[(index + 1) % points.length] ?? [x, y];
    const back = Math.hypot(px - x, py - y);
    const on = Math.hypot(nx - x, ny - y);
    const radius = typeof radii === 'number' ? radii : (radii[index] ?? 0);
    const cut = Math.min(radius, back / 2, on / 2);
    const from = `${at(x + ((px - x) * cut) / back)} ${at(y + ((py - y) * cut) / back)}`;
    const to = `${at(x + ((nx - x) * cut) / on)} ${at(y + ((ny - y) * cut) / on)}`;
    return `${index === 0 ? 'M' : 'L'} ${from} Q ${at(x)} ${at(y)} ${to}`;
  });
  return `${pieces.join(' ')} Z`;
}

function box(width: number, height: number): Point[] {
  const x = width / 2;
  const y = height / 2;
  return [
    [-x, -y],
    [x, -y],
    [x, y],
    [-x, y],
  ];
}

/** Points on a circle, or on two in turn. */
function around(count: number, radii: readonly number[], from = -90): Point[] {
  return Array.from({ length: count }, (_, index) => {
    const angle = ((from + (360 * index) / count) * Math.PI) / 180;
    const radius = radii[index % radii.length] ?? 0;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius] as const;
  });
}

function disc(radius: number, cx = 0, cy = 0): string {
  const r = at(radius);
  const side = (x: number): string => `${at(x)} ${at(cy)}`;
  return `M ${side(cx - radius)} A ${r} ${r} 0 1 1 ${side(cx + radius)} A ${r} ${r} 0 1 1 ${side(cx - radius)} Z`;
}

const filled = (d: string, fill: string): StickerPart => ({ kind: 'path', d, fill });

/** A shape with the white edge under it. */
const cut = (d: string, fill: string): StickerPart[] => [
  { kind: 'path', d, fill: 'none', stroke: slideStickerLine, strokeWidth: 2 * (EDGE + LINE) },
  { kind: 'path', d, fill: white, stroke: white, strokeWidth: 2 * EDGE },
  filled(d, fill),
];

/** A stroke of a brush, with the white edge under it. */
const drawn = (d: string, color: string, width: number): StickerPart[] => [
  {
    kind: 'path',
    d,
    fill: 'none',
    stroke: slideStickerLine,
    strokeWidth: width + 2 * (EDGE + LINE),
  },
  { kind: 'path', d, fill: 'none', stroke: white, strokeWidth: width + 2 * EDGE },
  { kind: 'path', d, fill: 'none', stroke: color, strokeWidth: width },
];

type Words = { width: number; height: number; at: (x: number, y: number) => StickerPart[] };

/** Words set in as many centred lines as they need. */
function wordsOf(text: string, font: SlideFontId, size: number, color: string): Words {
  const lines = linesWithin(text, font, size, WORDS_WIDE);
  const step = slideLineStep(font) * size;
  const height = lines.length * step;
  return {
    width: Math.max(...lines.map((line) => measureSlideText(line, font, size))),
    height,
    at: (x, y) =>
      lines.map((line, index) => ({
        kind: 'text',
        text: line,
        x: round1(x),
        baseline: round1(y - height / 2 + (index + 0.5) * step + (slideCapHeight(font) * size) / 2),
        font,
        size: round1(size),
        color,
      })),
  };
}

type Label = {
  font: SlideFontId;
  size: number;
  ground: string;
  color: string;
  /** From the words to the edge of the ground. */
  padding: { x: number; y: number };
  /** Half the height for a pill. */
  corner: number;
  /** What stands before the words, `room` wide, round its own centre. */
  sign?: { room: number; parts: (x: number) => StickerPart[] };
};

/** Words on a ground of their own size. */
function label(text: string, style: Label): StickerShapes {
  const { padding, sign } = style;
  const words = wordsOf(text, style.font, style.size, style.color);
  const room = sign?.room ?? 0;
  const width = words.width + room + 2 * padding.x;
  const height = words.height + 2 * padding.y;
  const ground = rounded(box(width, height), Math.min(style.corner, height / 2));
  return {
    width: width + 2 * EDGE,
    height: height + 2 * EDGE,
    parts: [
      ...cut(ground, style.ground),
      ...(sign?.parts(-width / 2 + padding.x + room / 2 - padding.x / 4) ?? []),
      ...words.at(room / 2, 0),
    ],
  };
}

/** Words in a speech bubble, whose tail goes down at the left. */
function bubble(text: string, style: Omit<Label, 'sign'>): StickerShapes {
  const words = wordsOf(text, style.font, style.size, style.color);
  const width = words.width + 2 * style.padding.x;
  const height = words.height + 2 * style.padding.y;
  const tail = 34;
  const [x, y] = [width / 2, height / 2];
  const top = -tail / 2;
  const outline: Point[] = [
    [-x, top - y],
    [x, top - y],
    [x, top + y],
    [-x + 104, top + y],
    [-x + 44, top + y + tail],
    [-x + 52, top + y],
    [-x, top + y],
  ];
  // The two corners at the tail are tight; the four of the bubble are round.
  const round = [style.corner, style.corner, style.corner, 6, 6, 6, style.corner];
  return {
    width: width + 2 * EDGE,
    height: height + tail + 2 * EDGE,
    parts: [...cut(rounded(outline, round), style.ground), ...words.at(0, top)],
  };
}

/** Words on a burst of rays, which grows with them. */
function burst(text: string): StickerShapes {
  const words = wordsOf(text, 'anton', 112, ink);
  const reach = Math.hypot(words.width, words.height) / 2 + 26;
  const outer = reach + 30;
  return {
    width: 2 * (outer + EDGE),
    height: 2 * (outer + EDGE),
    parts: [...cut(rounded(around(32, [outer, reach]), 14), sun), ...words.at(0, 0)],
  };
}

const PIN = (x: number, color: string, eye: string): StickerPart[] => [
  filled(
    `M ${at(x)} 34 C ${at(x - 10)} 18 ${at(x - 26)} 4 ${at(x - 26)} -10 A 26 26 0 1 1 ${at(x + 26)} -10 C ${at(x + 26)} 4 ${at(x + 10)} 18 ${at(x)} 34 Z`,
    color,
  ),
  filled(disc(10, x, -10), eye),
];

const TICK = 'M -40 4 L -12 32 L 42 -30';

function tick(x: number, color: string): StickerPart[] {
  return [
    {
      kind: 'path',
      d: `M ${at(x - 20)} 2 L ${at(x - 6)} 16 L ${at(x + 21)} -15`,
      fill: 'none',
      stroke: color,
      strokeWidth: 11,
    },
  ];
}

/** Three houses in a row, on the words' ground. */
function town(text: string): StickerShapes {
  const words = wordsOf(text, 'caveat-brush', 92, ink);
  const width = Math.max(words.width, 220) + 72;
  const height = words.height + 122;
  const foot = -height / 2 + 98;
  const house = (x: number, half: number, high: number, color: string): StickerPart[] => [
    filled(
      rounded(
        [
          [x - half, foot],
          [x - half, foot - high],
          [x, foot - high - half * 0.8],
          [x + half, foot - high],
          [x + half, foot],
        ],
        5,
      ),
      color,
    ),
    filled(
      rounded(
        box(16, 20).map(([a, b]) => [a + x, b + foot - 18] as const),
        3,
      ),
      sun,
    ),
  ];
  return {
    width: width + 2 * EDGE,
    height: height + 2 * EDGE,
    parts: [
      ...cut(rounded(box(width, height), 44), sun),
      ...house(-66, 32, 30, cobalt),
      ...house(66, 32, 26, violet),
      ...house(0, 38, 42, plum),
      ...words.at(0, foot + 6 + words.height / 2),
    ],
  };
}

/** Words over a tick on a round badge. */
function badge(text: string): StickerShapes {
  const words = wordsOf(text, 'anton', 104, white);
  const radius = Math.max(words.width / 2 + 44, words.height / 2 + 76);
  return {
    width: 2 * (radius + EDGE),
    height: 2 * (radius + EDGE),
    parts: [
      ...cut(disc(radius), violet),
      {
        kind: 'path',
        d: disc(radius - 14),
        fill: 'none',
        stroke: white,
        strokeWidth: 4,
      },
      ...words.at(0, -20),
      {
        kind: 'path',
        d: `M -26 ${at(words.height / 2 + 14)} L -8 ${at(words.height / 2 + 32)} L 28 ${at(words.height / 2 - 6)}`,
        fill: 'none',
        stroke: sun,
        strokeWidth: 13,
      },
    ],
  };
}

/** A star of four points; `room` more all round for what stands under it. */
const SPARK = (x: number, y: number, side: number, room = 0): string => {
  const waist = side * 0.16 + room / 2;
  const size = side + 2 * room;
  const p = (dx: number, dy: number): string => `${at(x + dx)} ${at(y + dy)}`;
  return [
    `M ${p(0, -size)}`,
    `Q ${p(waist, -waist)} ${p(size, 0)}`,
    `Q ${p(waist, waist)} ${p(0, size)}`,
    `Q ${p(-waist, waist)} ${p(-size, 0)}`,
    `Q ${p(-waist, -waist)} ${p(0, -size)} Z`,
  ].join(' ');
};

const SPARKS = [
  [-22, 16, 94],
  [78, -76, 42],
  [86, 74, 28],
] as const;

const square = (side: number, parts: readonly StickerPart[]): StickerShapes => ({
  width: side,
  height: side,
  parts,
});

/** A sticker's shapes for the words it says. */
export function stickerShapes(sticker: SlideStickerId, text: string): StickerShapes {
  switch (sticker) {
    case 'emoji':
      return square(EMOJI.side, [
        {
          kind: 'text',
          text,
          x: 0,
          baseline: round1(EMOJI.size * EMOJI.drop),
          font: 'jakarta-bold',
          size: EMOJI.size,
          color: ink,
        },
      ]);
    case 'mention':
      return label(text, {
        font: 'jakarta-bold',
        size: 64,
        ground: cobalt,
        color: white,
        padding: { x: 38, y: 20 },
        corner: 999,
      });
    case 'place':
      return label(text, {
        font: 'jakarta-bold',
        size: 60,
        ground: white,
        color: ink,
        padding: { x: 38, y: 22 },
        corner: 58,
        sign: { room: 66, parts: (x) => PIN(x, coral, white) },
      });
    case 'run':
      return burst(text);
    case 'open-seat':
      return label(text, {
        font: 'anton',
        size: 92,
        ground: coral,
        color: ink,
        padding: { x: 40, y: 14 },
        corner: 24,
      });
    case 'im-running':
      return bubble(text, {
        font: 'caveat-brush',
        size: 104,
        ground: cobalt,
        color: white,
        padding: { x: 46, y: 18 },
        corner: 48,
      });
    case 'vote':
      return badge(text);
    case 'meet-me':
      return label(text, {
        font: 'jakarta-bold',
        size: 62,
        ground: green,
        color: white,
        padding: { x: 40, y: 24 },
        corner: 999,
        sign: { room: 66, parts: (x) => PIN(x, sun, green) },
      });
    case 'my-town':
      return town(text);
    case 'thank-you':
      return label(text, {
        font: 'caveat-brush',
        size: 116,
        ground: plum,
        color: white,
        padding: { x: 48, y: 16 },
        corner: 999,
      });
    case 'join-us':
      return bubble(text, {
        font: 'jakarta-bold',
        size: 74,
        ground: violet,
        color: white,
        padding: { x: 42, y: 24 },
        corner: 44,
      });
    case 'hello':
      return bubble(text, {
        font: 'caveat-brush',
        size: 120,
        ground: sun,
        color: ink,
        padding: { x: 48, y: 14 },
        corner: 52,
      });
    case 'today':
      return label(text, {
        font: 'space-mono',
        size: 66,
        ground: ink,
        color: sun,
        padding: { x: 36, y: 20 },
        corner: 20,
        sign: { room: 64, parts: (x) => tick(x, sun) },
      });
    case 'star':
      return square(260, cut(rounded(around(10, [122, 58]), 14), sun));
    case 'heart':
      return square(
        250,
        cut(
          'M 0 98 C -44 64 -106 22 -106 -36 C -106 -74 -78 -96 -48 -96 C -26 -96 -10 -84 0 -66 C 10 -84 26 -96 48 -96 C 78 -96 106 -74 106 -36 C 106 22 44 64 0 98 Z',
          coral,
        ),
      );
    case 'check':
      return square(240, [
        ...cut(disc(108), green),
        { kind: 'path', d: TICK, fill: 'none', stroke: white, strokeWidth: 24 },
      ]);
    case 'arrow':
      return {
        width: 320,
        height: 220,
        parts: drawn(
          'M -134 58 C -92 -46 6 -74 122 -8 M 122 -8 C 100 -30 88 -50 82 -80 M 122 -8 C 92 0 72 14 54 38',
          coral,
          20,
        ),
      };
    case 'circle':
      return {
        width: 480,
        height: 260,
        parts: drawn(
          'M 128 -98 C -20 -126 -214 -88 -216 6 C -218 92 -72 110 34 102 C 150 94 220 48 212 -14 C 204 -76 98 -106 -34 -92',
          sun,
          16,
        ),
      };
    case 'underline':
      return {
        width: 480,
        height: 110,
        parts: drawn(
          'M -214 -6 C -96 -30 66 -34 212 -20 M 212 -20 C 92 -14 -28 0 -118 28',
          coral,
          18,
        ),
      };
    case 'sparkles':
      // The points are too sharp for a stroke round them, so what stands under is a larger one.
      return square(290, [
        ...SPARKS.map(([x, y, side]) => filled(SPARK(x, y, side, EDGE + LINE), slideStickerLine)),
        ...SPARKS.map(([x, y, side]) => filled(SPARK(x, y, side, EDGE), white)),
        ...SPARKS.map(([x, y, side]) => filled(SPARK(x, y, side), sun)),
      ]);
    case 'sun':
      return square(280, [
        ...cut(rounded(around(24, [130, 92]), 12), coral),
        filled(disc(72), sun),
      ]);
    case 'megaphone':
      return {
        width: 290,
        height: 240,
        parts: [
          ...cut(
            rounded(
              [
                [-56, 34],
                [-14, 34],
                [2, 102],
                [-38, 102],
              ],
              12,
            ),
            plum,
          ),
          ...cut(
            rounded(
              [
                [-118, -34],
                [-34, -40],
                [78, -100],
                [78, 92],
                [-34, 46],
                [-118, 40],
              ],
              18,
            ),
            cobalt,
          ),
          filled(
            rounded(
              [
                [64, -100],
                [92, -100],
                [92, 92],
                [64, 92],
              ],
              12,
            ),
            sun,
          ),
          ...drawn('M 118 -32 C 132 -14 132 6 118 24', coral, 12),
        ],
      };
    case 'ballot':
      return square(270, [
        ...cut(
          rounded(
            [
              [-62, -112],
              [62, -112],
              [62, 30],
              [-62, 30],
            ],
            10,
          ),
          white,
        ),
        {
          kind: 'path',
          d: 'M -30 -66 L -8 -44 L 34 -90',
          fill: 'none',
          stroke: green,
          strokeWidth: 16,
        },
        ...cut(
          rounded(
            [
              [-112, -12],
              [112, -12],
              [100, 112],
              [-100, 112],
            ],
            16,
          ),
          cobalt,
        ),
        filled(
          rounded(
            [
              [-78, 8],
              [78, 8],
              [78, 24],
              [-78, 24],
            ],
            6,
          ),
          ink,
        ),
      ]);
  }
}
