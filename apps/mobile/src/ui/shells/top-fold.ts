import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';

/**
 * How the bars at the top of a phone's window make room for the screen in front. The screen says that
 * it lies under them, keeps their room free itself, and moves them and what of its own goes with them
 * up and back. Only their place on the screen changes, so nothing is laid out while a finger moves.
 */
export type TopFold = {
  /** What the shell's bars cover of the screen that lies under them; 0 for every other screen. */
  room: number;
  /** What of that room stays covered whatever moves: the status bar's. */
  stays: number;
  /** How far the top is moved up now; 0 where it stands. */
  away: number;
  /** The caller lies under the bars from now on, until it calls what this returns. */
  hold: () => () => void;
  /** Moves the top up by this much; 0 brings it back. */
  fold: (distance: number) => void;
};

export const TopFoldContext = createContext<TopFold | null>(null);

/** The fold of a shell whose bars take `height`, `stays` of it for the status bar. */
export function useFoldOf(height: number, stays: number): TopFold {
  const [holders, setHolders] = useState(0);
  const [away, setAway] = useState(0);
  const hold = useCallback(() => {
    setHolders((count) => count + 1);
    return () => {
      setHolders((count) => count - 1);
      setAway(0);
    };
  }, []);
  const held = holders > 0;
  return useMemo(
    () => ({
      room: held ? height : 0,
      stays: held ? stays : 0,
      away: held ? away : 0,
      hold,
      fold: setAway,
    }),
    [held, height, stays, away, hold],
  );
}

/** For a screen: lies under the shell's bars while `holds`. Outside a shell there are none, and the screen's own top folds alone. */
export function useTopFold(holds: boolean): TopFold {
  const own = useFoldOf(0, 0);
  const fold = useContext(TopFoldContext) ?? own;
  const { hold } = fold;
  // Before the first paint, so the screen never stands in two places.
  useLayoutEffect(() => (holds ? hold() : undefined), [holds, hold]);
  return fold;
}
