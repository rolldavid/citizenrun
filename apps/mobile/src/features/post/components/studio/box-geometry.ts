import { size } from '@/ui/tokens';

// What a finger or a pointer meets on a slide being made: the texts and stickers, and, for a
// pointer, the corners and the sides of the selected one. Pure; the functions a gesture calls are
// worklets.

/** A box as it stands on the stage, in points: its centre, its frame's size and its turn. */
export type BoxPlace = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Degrees, clockwise. */
  turn: number;
};

export type CornerName = 'nw' | 'ne' | 'sw' | 'se';
export type SideName = 'w' | 'e';

export type Hit =
  | { kind: 'corner'; name: CornerName }
  | { kind: 'side'; name: SideName }
  /** Just outside a corner, where a drag turns the box. */
  | { kind: 'turn'; name: CornerName }
  | { kind: 'box'; id: string }
  | { kind: 'ground' };

const HALF_TURN = 180;
/** How near its middle a pointer meets a corner, and how near the line it meets a side. */
export const CORNER_REACH = 12;
const SIDE_REACH = 7;
/** How far outside a corner a drag still turns the box. */
const TURN_REACH = 34;

/** An offset from a box's centre, turned with the box. */
export function turned(x: number, y: number, degrees: number): { x: number; y: number } {
  'worklet';
  const angle = (degrees * Math.PI) / HALF_TURN;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

/** Where a corner is, as the signs of its offset from the centre. */
export function signsOf(name: CornerName): { x: 1 | -1; y: 1 | -1 } {
  'worklet';
  return {
    x: name === 'ne' || name === 'se' ? 1 : -1,
    y: name === 'sw' || name === 'se' ? 1 : -1,
  };
}

/** True where a point lies on a box, which is never smaller than a target. */
export function onBox(x: number, y: number, box: BoxPlace): boolean {
  'worklet';
  const at = turned(x - box.x, y - box.y, -box.turn);
  return (
    Math.abs(at.x) <= Math.max(box.width, size.target) / 2 &&
    Math.abs(at.y) <= Math.max(box.height, size.target) / 2
  );
}

/** How far a point is from the edge of a box; 0 on it. */
export function awayFrom(x: number, y: number, box: BoxPlace): number {
  'worklet';
  const at = turned(x - box.x, y - box.y, -box.turn);
  return Math.hypot(
    Math.max(Math.abs(at.x) - box.width / 2, 0),
    Math.max(Math.abs(at.y) - box.height / 2, 0),
  );
}

/**
 * What stands at a point: a corner of the selected box, a side of it, the room outside a corner,
 * else the box on top, else the slide itself. `boxes` are back to front. A finger gives no selected
 * box: it takes the box itself, and two of them size and turn it.
 */
export function hitAt(
  x: number,
  y: number,
  boxes: readonly BoxPlace[],
  selected: { place: BoxPlace; sides: boolean } | null,
): Hit {
  'worklet';
  let turns: Hit | null = null;
  if (selected !== null) {
    const { place, sides } = selected;
    const at = turned(x - place.x, y - place.y, -place.turn);
    const name: CornerName = at.y < 0 ? (at.x < 0 ? 'nw' : 'ne') : at.x < 0 ? 'sw' : 'se';
    // From the frame's lines, outward.
    const across = Math.abs(at.x) - place.width / 2;
    const down = Math.abs(at.y) - place.height / 2;
    if (Math.max(Math.abs(across), Math.abs(down)) <= CORNER_REACH) return { kind: 'corner', name };
    if (sides && Math.abs(across) <= SIDE_REACH && down < 0) {
      return { kind: 'side', name: at.x < 0 ? 'w' : 'e' };
    }
    const outside = across > 0 || down > 0;
    if (outside && Math.max(Math.abs(across), Math.abs(down)) <= TURN_REACH) {
      turns = { kind: 'turn', name };
    }
  }
  for (let index = boxes.length - 1; index >= 0; index -= 1) {
    const box = boxes[index];
    if (box !== undefined && onBox(x, y, box)) return { kind: 'box', id: box.id };
  }
  return turns ?? { kind: 'ground' };
}

/** A box drawn larger or smaller from one corner, while the corner across from it stays. */
export type Pulled = { scale: number; x: number; y: number };

/**
 * Where a box goes as one of its corners is pulled by `dx`, `dy` points. `words` is what grows with
 * the scale, in points at `scale`: the box without the room its frame stands off.
 */
export function pullCorner(
  box: { x: number; y: number; turn: number; scale: number },
  words: { width: number; height: number },
  name: CornerName,
  dx: number,
  dy: number,
  range: { min: number; max: number },
): Pulled {
  'worklet';
  const sign = signsOf(name);
  // From the corner that stays to the one in the hand.
  const across = turned(sign.x * words.width, sign.y * words.height, box.turn);
  const length = across.x * across.x + across.y * across.y;
  const pulled = 1 + (dx * across.x + dy * across.y) / Math.max(length, 1);
  const scale = Math.min(Math.max(box.scale * pulled, range.min), range.max);
  const grown = scale / box.scale - 1;
  return { scale, x: box.x + (across.x * grown) / 2, y: box.y + (across.y * grown) / 2 };
}

const RESIZE = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const;
const EIGHTH = 45;
/** A bent arrow with a head at each end, in white with a dark edge: no browser has a cursor for a turn. */
const TURN_ARROW =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' fill='none' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 18A10 10 0 0 1 18 6M14.5 3 18 6l-3 3.5M3 14.5 6 18l3.5-3' stroke='%23111433' stroke-width='5'/%3E%3Cpath d='M6 18A10 10 0 0 1 18 6M14.5 3 18 6l-3 3.5M3 14.5 6 18l3.5-3' stroke='white' stroke-width='2'/%3E%3C/svg%3E\") 12 12, grab";

/** What a pointer looks like over a place on the stage. It turns with the box. */
export function cursorFor(hit: Hit, turn: number, ground: string): string {
  switch (hit.kind) {
    case 'corner':
    case 'side': {
      const from =
        hit.kind === 'side' ? 0 : hit.name === 'nw' || hit.name === 'se' ? EIGHTH : 3 * EIGHTH;
      const step = Math.round((from + turn) / EIGHTH);
      return RESIZE[((step % 4) + 4) % 4] ?? 'move';
    }
    case 'turn':
      return TURN_ARROW;
    case 'box':
      return 'move';
    case 'ground':
      return ground;
  }
}
