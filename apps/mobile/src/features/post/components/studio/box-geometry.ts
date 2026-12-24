import { size } from '@/ui/tokens';

// What a finger or a pointer meets on a slide being made: the boxes, and the handles of the
// selected one. Pure; the functions a gesture calls are worklets.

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
export type HandleName = CornerName | 'w' | 'e' | 'turn';
/** A handle, by where its middle stands from the box's centre before the box is turned. */
export type HandlePlace = { name: HandleName; x: number; y: number };

export type Hit =
  { kind: 'handle'; name: HandleName } | { kind: 'box'; id: string } | { kind: 'ground' };

const HALF_TURN = 180;

/** An offset from a box's centre, turned with the box. */
export function turned(x: number, y: number, degrees: number): { x: number; y: number } {
  'worklet';
  const angle = (degrees * Math.PI) / HALF_TURN;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

/**
 * How far from the centre a handle stands along a frame `length` long: on the frame, and outside it
 * where the frame is too short to keep two targets apart, or three where one stands between them.
 * Across, what stands between is the box itself, which is still to be moved.
 */
export function reachOf(length: number, between: boolean): number {
  'worklet';
  return Math.max(length / 2, between ? size.target : size.target / 2);
}

/**
 * The handles of a selected box: one on each corner of its frame, one at each side of a box of
 * several lines, and the turn handle on its stem, above the frame or under it.
 */
export function handlePlaces(
  frame: { width: number; height: number },
  { sides, under }: { sides: boolean; under: boolean },
): HandlePlace[] {
  const across = reachOf(frame.width, true);
  const down = reachOf(frame.height, sides);
  const stem = frame.height / 2 + size.studioTurnStem;
  return [
    { name: 'nw', x: -across, y: -down },
    { name: 'ne', x: across, y: -down },
    { name: 'sw', x: -across, y: down },
    { name: 'se', x: across, y: down },
    ...(sides
      ? [
          { name: 'w' as const, x: -across, y: 0 },
          { name: 'e' as const, x: across, y: 0 },
        ]
      : []),
    { name: 'turn', x: 0, y: under ? stem : -stem },
  ];
}

/**
 * True where the turn handle of a box goes under its frame: above it the handle would stand off
 * the stage or in its first target's room, and under it there is a place.
 */
export function turnsUnder(place: BoxPlace, stage: { width: number; height: number }): boolean {
  const stem = place.height / 2 + size.studioTurnStem;
  const inside = (y: number): boolean => {
    const at = turned(0, y, place.turn);
    const half = size.target / 2;
    return (
      place.x + at.x >= 0 &&
      place.x + at.x <= stage.width &&
      place.y + at.y >= half &&
      place.y + at.y <= stage.height - half
    );
  };
  return !inside(-stem) && inside(stem);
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

/**
 * What stands at a point: the nearest handle of the selected box within its target, else the box
 * on top, else the slide itself. `boxes` are back to front.
 */
export function hitAt(
  x: number,
  y: number,
  boxes: readonly BoxPlace[],
  selected: { place: BoxPlace; handles: readonly HandlePlace[] } | null,
): Hit {
  'worklet';
  if (selected !== null) {
    const { place, handles } = selected;
    const at = turned(x - place.x, y - place.y, -place.turn);
    let nearest: HandleName | null = null;
    let least = size.target / 2;
    for (const handle of handles) {
      const away = Math.max(Math.abs(at.x - handle.x), Math.abs(at.y - handle.y));
      if (away <= least) {
        least = away;
        nearest = handle.name;
      }
    }
    if (nearest !== null) return { kind: 'handle', name: nearest };
  }
  for (let index = boxes.length - 1; index >= 0; index -= 1) {
    const box = boxes[index];
    if (box !== undefined && onBox(x, y, box)) return { kind: 'box', id: box.id };
  }
  return { kind: 'ground' };
}
