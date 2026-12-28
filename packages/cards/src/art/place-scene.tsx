import type { JSX } from 'react';
import { Circle, G, Path } from '@citizenrun/cards/primitives';
import { round1 } from '../canvas.ts';
import { LinearGradientDef, paintOf, twoStops } from '../primitives/gradients.tsx';

// CARD-place-scene: the drawing of the two cards that ask where a person is. Four houses of
// government stand in a quiet row, and a pin stands in the middle of them. It is written by hand on
// the grid of the office drawings, side by side, and shows no place: nothing in it has the outline of
// a district, a county or a state.

export type PlaceSceneMark =
  /** The place is not known: the pin has its plain hole. */
  | 'open'
  /** The place is known and may be out of date: the pin asks. */
  | 'question';

export type PlaceSceneColors = {
  /** The houses, and what stands back on them. */
  ink: string;
  tone: string;
  /** The ground the scene stands on: what is cut out of the houses and the pin. */
  paper: string;
  /** The doors. */
  spot: string;
  /** The two ends of the gradient that paints the pin. */
  pin: readonly [start: string, end: string];
};

/** The scene's own grid: as wide as the row, from the top of the pin to the ground. */
export const PLACE_SCENE = { width: 438, top: -150, ground: 88 } as const;

/** The walls of the four, from left to right: a town hall, a county courthouse, a state house and the Congress. */
const WALLS =
  'M42.5 8A3 3 0 0 1 45.5 8L81 29.5A2 2 0 0 1 80 33L8 33A2 2 0 0 1 7 29.5ZM7 35H81A2 2 0 0 1 83 37V40A2 2 0 0 1 81 42H7A2 2 0 0 1 5 40V37A2 2 0 0 1 7 35ZM12 44H16A2 2 0 0 1 18 46V74H10V46A2 2 0 0 1 12 44ZM27 44H31A2 2 0 0 1 33 46V74H25V46A2 2 0 0 1 27 44ZM57 44H61A2 2 0 0 1 63 46V74H55V46A2 2 0 0 1 57 44ZM72 44H76A2 2 0 0 1 78 46V74H70V46A2 2 0 0 1 72 44ZM7 74H81A2 2 0 0 1 83 76V81H5V76A2 2 0 0 1 7 74ZM2 81H86A2 2 0 0 1 88 83V88H0V83A2 2 0 0 1 2 81Z' +
  'M136.5 4.5A2.5 2.5 0 0 1 139.5 4.5L153.5 17.5A1.5 1.5 0 0 1 152 20L124 20A1.5 1.5 0 0 1 122.5 17.5ZM124 18H152V88H124V18ZM96 50H180A2 2 0 0 1 182 52V55A2 2 0 0 1 180 57H96A2 2 0 0 1 94 55V52A2 2 0 0 1 96 50ZM98 55H178V88H98V55Z' +
  'M284 34V22a16 16 0 0 1 32 0V34ZM260 32H340A2 2 0 0 1 342 34V38A2 2 0 0 1 340 40H260A2 2 0 0 1 258 38V34A2 2 0 0 1 260 32ZM264 42H266A2 2 0 0 1 268 44V74H262V44A2 2 0 0 1 264 42ZM274 42H276A2 2 0 0 1 278 44V74H272V44A2 2 0 0 1 274 42ZM284 42H286A2 2 0 0 1 288 44V74H282V44A2 2 0 0 1 284 42ZM314 42H316A2 2 0 0 1 318 44V74H312V44A2 2 0 0 1 314 42ZM324 42H326A2 2 0 0 1 328 44V74H322V44A2 2 0 0 1 324 42ZM334 42H336A2 2 0 0 1 338 44V74H332V44A2 2 0 0 1 334 42ZM260 74H340A2 2 0 0 1 342 76V81H258V76A2 2 0 0 1 260 74ZM258 81H342A2 2 0 0 1 344 83V88H256V83A2 2 0 0 1 258 81Z' +
  'M379 12H409A3 3 0 0 1 412 15V19H376V15A3 3 0 0 1 379 12ZM366 19H422A3 3 0 0 1 425 22V26H363V22A3 3 0 0 1 366 19ZM354 26H434A2 2 0 0 1 436 28V32A2 2 0 0 1 434 34H354A2 2 0 0 1 352 32V28A2 2 0 0 1 354 26ZM354.5 34H360V60H354.5V34ZM365 34H370.5V60H365V34ZM375.5 34H381V60H375.5V34ZM386 34H391.5V60H386V34ZM396.5 34H402V60H396.5V34ZM407 34H412.5V60H407V34ZM417.5 34H423V60H417.5V34ZM428 34H433.5V60H428V34ZM353 60H435A3 3 0 0 1 438 63V88H350V63A3 3 0 0 1 353 60Z';
/** What stands back on them: the gable of the town hall and the faces of the two clocks. */
const QUIET =
  'M43.5 16A1.5 1.5 0 0 1 44.5 16L64.5 27A1 1 0 0 1 64 29L24 29A1 1 0 0 1 23.5 27Z' +
  'M129 35a9 9 0 1 1 18 0a9 9 0 1 1 -18 0Z' +
  'M290 21a10 10 0 1 1 20 0a10 10 0 1 1 -20 0Z';
/** The wall behind the columns of the Congress. */
const COLONNADE = 'M354.5 33H433.5V61H354.5Z';
/** The hands of the two clocks. */
const HANDS =
  'M138 28H138A1.5 1.5 0 0 1 139.5 29.5V35A1.5 1.5 0 0 1 138 36.5H138A1.5 1.5 0 0 1 136.5 35V29.5A1.5 1.5 0 0 1 138 28ZM138 33.5H142.5A1.5 1.5 0 0 1 144 35V35A1.5 1.5 0 0 1 142.5 36.5H138A1.5 1.5 0 0 1 136.5 35V35A1.5 1.5 0 0 1 138 33.5Z' +
  'M300 13H300A1.5 1.5 0 0 1 301.5 14.5V21A1.5 1.5 0 0 1 300 22.5H300A1.5 1.5 0 0 1 298.5 21V14.5A1.5 1.5 0 0 1 300 13ZM300 19.5H305.5A1.5 1.5 0 0 1 307 21V21A1.5 1.5 0 0 1 305.5 22.5H300A1.5 1.5 0 0 1 298.5 21V21A1.5 1.5 0 0 1 300 19.5Z';
/** Their windows, and the frames of the doors that stand on the ground. */
const OPENINGS =
  'M130 90V74a8 8 0 0 1 16 0V90ZM104 64H108A2 2 0 0 1 110 66V74A2 2 0 0 1 108 76H104A2 2 0 0 1 102 74V66A2 2 0 0 1 104 64ZM115 64H119A2 2 0 0 1 121 66V74A2 2 0 0 1 119 76H115A2 2 0 0 1 113 74V66A2 2 0 0 1 115 64ZM157 64H161A2 2 0 0 1 163 66V74A2 2 0 0 1 161 76H157A2 2 0 0 1 155 74V66A2 2 0 0 1 157 64ZM168 64H172A2 2 0 0 1 174 66V74A2 2 0 0 1 172 76H168A2 2 0 0 1 166 74V66A2 2 0 0 1 168 64Z' +
  'M386 90V74a8 8 0 0 1 16 0V90ZM359 69H363A2 2 0 0 1 365 71V78A2 2 0 0 1 363 80H359A2 2 0 0 1 357 78V71A2 2 0 0 1 359 69ZM373 69H377A2 2 0 0 1 379 71V78A2 2 0 0 1 377 80H373A2 2 0 0 1 371 78V71A2 2 0 0 1 373 69ZM411 69H415A2 2 0 0 1 417 71V78A2 2 0 0 1 415 80H411A2 2 0 0 1 409 78V71A2 2 0 0 1 411 69ZM425 69H429A2 2 0 0 1 431 71V78A2 2 0 0 1 429 80H425A2 2 0 0 1 423 78V71A2 2 0 0 1 425 69Z';
/** One door each. */
const DOORS =
  'M38 72V57a6 6 0 0 1 12 0v15Z' +
  'M132 88V74a6 6 0 0 1 12 0V88Z' +
  'M294 72V57a6 6 0 0 1 12 0v15Z' +
  'M388 88V74a6 6 0 0 1 12 0V88Z';

/** The pin: a round head over a point that touches the ground, and the line its gradient runs along. */
export const PLACE_SCENE_PIN =
  'M215.3 85.6L154.9 -51.8A70 70 0 1 1 283.1 -51.8L222.7 85.6A4 4 0 0 1 215.3 85.6Z';
const PIN_LINE = { x1: 159, y1: -140, x2: 279, y2: 80 } as const;
const HOLE = { cx: 219, cy: -80, r: 26 } as const;
/** The question mark in its head, a line and a dot. */
const QUESTION =
  'M197.5 -95.5A21.5 21.5 0 1 1 224.5 -74.7V-68.5a5.5 5.5 0 0 1 -11 0V-79.5a5.5 5.5 0 0 1 5.5 -5.5A10.5 10.5 0 1 0 208.5 -95.5a5.5 5.5 0 0 1 -11 0Z' +
  'M212 -49.5a7 7 0 1 1 14 0a7 7 0 1 1 -14 0Z';

export type PlaceSceneProps = {
  /** The left end of the row, the ground it stands on, and the units of the canvas in one of its own. */
  x: number;
  ground: number;
  scale: number;
  mark: PlaceSceneMark;
  colors: PlaceSceneColors;
  /** The id of the pin's gradient: one no other gradient of the canvas has. */
  gradientId: string;
};

/** Inside a canvas: the scene, whole. */
export function PlaceScene(props: PlaceSceneProps): JSX.Element {
  const { x, ground, scale, mark, colors, gradientId } = props;
  const top = round1(ground - PLACE_SCENE.ground * scale);
  return (
    <G
      transform={`translate(${String(round1(x))} ${String(top)}) scale(${String(Math.round(scale * 1000) / 1000)})`}
    >
      <LinearGradientDef
        id={gradientId}
        line={PIN_LINE}
        stops={twoStops(colors.pin[0], colors.pin[1])}
      />
      <Path d={COLONNADE} fill={colors.tone} />
      <Path d={WALLS} fill={colors.ink} />
      <Path d={QUIET} fill={colors.tone} />
      <Path d={HANDS} fill={colors.ink} />
      <Path d={OPENINGS} fill={colors.paper} />
      <Path d={DOORS} fill={colors.spot} />
      <Path d={PLACE_SCENE_PIN} fill={paintOf(gradientId)} />
      {mark === 'question' ? (
        <Path d={QUESTION} fill={colors.paper} />
      ) : (
        <Circle cx={HOLE.cx} cy={HOLE.cy} r={HOLE.r} fill={colors.paper} />
      )}
    </G>
  );
}
