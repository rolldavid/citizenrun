import { space } from '@/ui/tokens';

/** A place of what is moved, in points: to the right and down as it goes on. */
export type Point = { x: number; y: number };

/** Whether the top is out of the way, and where the finger last turned round, in points of what it moves. */
export type Away = { away: boolean; turn: Point };

/** How far a list or a map is moved before the top goes out of the way, and back before it returns. */
const AWAY_AFTER = space.x6;
const BACK_AFTER = space.x6;

/**
 * One step of a scroll or a drag: `at` grows to the right and down as what is read moves left and up.
 * Going on moves the top away, and so does a drag sideways; a small pull back brings it back.
 */
export function stepAway({ away, turn }: Away, at: Point): Away {
  if (away) {
    if (turn.y - at.y >= BACK_AFTER) return { away: false, turn: at };
    return at.y > turn.y ? { away, turn: at } : { away, turn };
  }
  const aside = Math.abs(at.x - turn.x);
  if (at.y - turn.y >= AWAY_AFTER || aside >= AWAY_AFTER) return { away: true, turn: at };
  // A pull back starts anew from here; a drag sideways that sinks a little goes on.
  if (at.y < turn.y) return { away, turn: turn.y - at.y > aside ? at : { x: turn.x, y: at.y } };
  return { away, turn };
}
