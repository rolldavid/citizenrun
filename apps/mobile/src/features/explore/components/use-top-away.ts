import { useCallback, useEffect, useRef, useState } from 'react';

import type { AnimatedStyle } from '@/ui/motion';
import { useMoveUp } from '@/ui/motion';
import { useScreenReader } from '@/ui/screen-reader';
import { useTopFold } from '@/ui/shells/top-fold';
import { space } from '@/ui/tokens';

import { stepAway } from './step-away';
import type { Point } from './step-away';

export type TopAway = {
  /** What the shell's bars cover of the screen's top: the screen keeps it free. */
  room: number;
  /** Under another page, how far the screen reaches up by itself to stay where it was. */
  reach: number;
  /** How far the top is moved up now. */
  distance: number;
  /** For every view that goes with it. */
  style: AnimatedStyle;
  onScroll: (offset: number, most: number) => void;
  onDrag: (by: Point) => void;
  /** Brings the top back. */
  back: () => void;
};

/**
 * On a phone the header and the search row, `controlsHeight` high, go out of the way while the list or
 * the map is read, and come back with a small pull back, at the top of the list, or as soon as the
 * keyboard reaches them. What stands under them moves up with them and stays. Under another page
 * (`behind`) the bars are that page's, and the screen keeps its box, so that a map in it does not move.
 * With a screen reader on it all stays: its cursor finds nothing that is off the screen.
 */
export function useTopAway(folds: boolean, behind: boolean, controlsHeight: number): TopAway {
  const holds = folds && !behind;
  const { room: given, stays, away, fold } = useTopFold(holds);
  const [kept, setKept] = useState(0);
  if (given > 0 && given !== kept) setKept(given);
  const reach = folds && behind ? kept : 0;
  const room = given + reach;
  // What stays keeps a little ground over it.
  const whole = Math.max(0, room - stays + controlsHeight - space.x2);
  const turn = useRef<Point | null>(null);
  useEffect(() => {
    if (!holds) turn.current = null;
  }, [holds]);
  const back = useCallback(() => {
    fold(0);
  }, [fold]);
  const read = useScreenReader();
  useEffect(() => {
    if (read) back();
  }, [read, back]);
  const moves = holds && !read;
  const step = (at: Point): void => {
    const next = stepAway({ away: away > 0, turn: turn.current ?? at }, at);
    turn.current = next.turn;
    if (next.away !== away > 0) fold(next.away ? whole : 0);
  };
  return {
    room,
    reach,
    distance: away,
    style: useMoveUp(away),
    onScroll: (offset, most) => {
      if (!moves) return;
      const at = { x: 0, y: Math.min(offset, most) };
      if (at.y > whole) {
        step(at);
        return;
      }
      // Near its top the list has nothing to show in the room the top would leave.
      turn.current = at;
      if (away > 0) fold(0);
    },
    onDrag: (by) => {
      if (!moves) return;
      if (by.x === 0 && by.y === 0) turn.current = { x: 0, y: 0 };
      else step({ x: 0 - by.x, y: 0 - by.y });
    },
    back,
  };
}
