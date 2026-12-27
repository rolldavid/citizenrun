/** How long after a press a second one still belongs to it, and how near: the library's own measure of a double tap. */
const DOUBLE_PRESS_MS = 500;
const DOUBLE_PRESS_POINTS = 30;

/** What the library would read of the second press: any of them stops a camera move that runs. */
const HELD_BACK = ['mousedown', 'touchstart', 'touchend', 'dblclick'] as const;

export type DoublePress = {
  /** The press just made hit something. */
  hit: () => void;
  /** Whether the press being made is the second one on what the last one hit. */
  repeats: () => boolean;
  release: () => void;
};

/**
 * A press that hit something is answered with a move of the map. The second press of a double click or
 * of a double tap would stop that move where it is, and then zoom: the library, which listens inside
 * `box`, is not told of it. A second finger is another gesture and passes.
 */
export function attachDoublePress(box: HTMLElement): DoublePress {
  let down: { x: number; y: number } | null = null;
  let last: { x: number; y: number; time: number } | null = null;
  let repeat = false;

  const onDown = (event: PointerEvent): void => {
    down = { x: event.clientX, y: event.clientY };
    repeat =
      event.isPrimary &&
      last !== null &&
      performance.now() - last.time < DOUBLE_PRESS_MS &&
      Math.hypot(down.x - last.x, down.y - last.y) < DOUBLE_PRESS_POINTS;
  };
  const holdBack = (event: Event): void => {
    if (repeat) event.stopPropagation();
  };

  box.addEventListener('pointerdown', onDown, true);
  for (const type of HELD_BACK)
    box.addEventListener(type, holdBack, { capture: true, passive: true });
  return {
    hit: () => {
      if (down !== null) last = { ...down, time: performance.now() };
    },
    repeats: () => repeat,
    release: () => {
      box.removeEventListener('pointerdown', onDown, true);
      for (const type of HELD_BACK) box.removeEventListener(type, holdBack, true);
    },
  };
}
