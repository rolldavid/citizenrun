import { oneTurn } from '@citizenrun/cards/slide';

import { turned } from './box-geometry';

// Two fingers on the stage: how far apart they are, the way they point, and what they have done to
// what they hold since the second one came down. Pure; every function is a worklet.

type Point = { x: number; y: number };

/** Two fingers as one: the point between them, the way from one to the other, and its length. */
export type Fingers = Point & { gap: number; angle: number };

/** What two fingers do: what was between them stays between them. */
export type Spread = {
  /** How many times as far apart they are. */
  scale: number;
  /** Where the point between them was, and where it is. */
  from: Point;
  to: Point;
};

const HALF_TURN = 180;
/** Fingers never stand on one point: a gap of nothing would enlarge without end. */
const LEAST_GAP = 1;
/** How near a multiple of 45 degrees a turn is held on it, and from where it is followed again. */
const HELD = 2;
const FREE = 6;
const TURN_STEP = 45;

export function fingersOf(one: Point, other: Point): Fingers {
  'worklet';
  const dx = other.x - one.x;
  const dy = other.y - one.y;
  return {
    x: (one.x + other.x) / 2,
    y: (one.y + other.y) / 2,
    gap: Math.max(Math.hypot(dx, dy), LEAST_GAP),
    angle: (Math.atan2(dy, dx) * HALF_TURN) / Math.PI,
  };
}

export function spreadOf(from: Fingers, to: Fingers): Spread {
  'worklet';
  return {
    scale: to.gap / from.gap,
    from: { x: from.x, y: from.y },
    to: { x: to.x, y: to.y },
  };
}

/** How far the fingers turned from one report to the next: the shorter way round. */
export function turnedBy(before: Fingers, now: Fingers): number {
  'worklet';
  return oneTurn(now.angle - before.angle);
}

/**
 * Where the centre of what is held goes. It is carried with the point between the fingers, and when
 * they are on it (`pivots`) it is also scaled and turned round that point, so that each finger keeps
 * the letter it is on. Fingers beside it would swing it round them: it then turns on its own centre.
 */
export function carried(
  centre: Point,
  { from, to }: Spread,
  grown: number,
  degrees: number,
  pivots: boolean,
): Point {
  'worklet';
  const away = { x: centre.x - from.x, y: centre.y - from.y };
  const next = pivots ? turned(away.x * grown, away.y * grown, degrees) : away;
  return { x: to.x + next.x, y: to.y + next.y };
}

/**
 * A turn that is held for a moment at every 45 degrees. It is let go without a jump: from the line
 * the box catches up with the hand over the next degrees.
 */
function heldTurn(degrees: number): { rotation: number; snapped: boolean } {
  'worklet';
  const near = Math.round(degrees / TURN_STEP) * TURN_STEP;
  const off = degrees - near;
  const far = Math.abs(off);
  if (far < HELD) return { rotation: oneTurn(near), snapped: true };
  if (far >= FREE) return { rotation: oneTurn(degrees), snapped: false };
  const caught = ((far - HELD) * FREE) / (FREE - HELD);
  return { rotation: oneTurn(near + Math.sign(off) * caught), snapped: false };
}

/**
 * The turn of a box that stood at `start` and was twisted since. One that stood on a line of 45
 * degrees stays on it while it is only scaled; one that did not follows the hand from the first
 * degree. The lines are shown and felt once it has `swung`: turned far enough to be meant.
 */
export function turnOf(
  start: number,
  twisted: number,
  swung: boolean,
): { rotation: number; snapped: boolean; swung: boolean } {
  'worklet';
  if (twisted === 0) return { rotation: start, snapped: false, swung };
  const meant = swung || Math.abs(twisted) >= FREE;
  const goal = oneTurn(start + twisted);
  if (!meant && start % TURN_STEP !== 0) return { rotation: goal, snapped: false, swung: false };
  const { rotation, snapped } = heldTurn(goal);
  return { rotation, snapped: snapped && meant, swung: meant };
}
