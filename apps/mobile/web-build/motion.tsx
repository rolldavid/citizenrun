// What the web build runs in place of react-native-reanimated and react-native-worklets, which bring
// about 80 KB gzipped to every page's first load: the part of both that the app reads, for a page with
// one thread. metro.config.cjs resolves the two packages to this file on the web; the phones hold the
// packages themselves. Timed changes are the browser's own CSS transitions. A value that moves by hand
// writes itself to the page at each frame, without a render. The motion is the library's: the same
// curves, the same springs, the same order of what ends and what begins.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, JSX, Ref } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

type Finished = (finished: boolean) => void;

/** One motion of a number, as the frame loop drives it. */
type Run = {
  /** The number it is at; before it starts, the number it goes to. */
  at: number;
  /** Made of other runs: it plays even where the value is there already. */
  whole: boolean;
  begin: (from: number, now: number, before: Run | null) => void;
  /** Moves to the time `now`; true at its end. */
  step: (now: number) => boolean;
  end?: Finished | undefined;
  isOver?: boolean;
  /** Points a second, for the spring that takes over. */
  speed?: number;
  /** What a run to the same place goes on from. */
  timing?: { to: number; from: number; since: number };
  spring?: { to: number; energy: number };
};

type Reader = () => void;

/** The values that are read while something is drawn, so it can be drawn again when one changes. */
let reading: Set<Mutable<unknown>> | null = null;

/** What waits to be drawn: a style that reads three values is written once for all three. */
const waiting = new Set<Reader>();

function drawAll(): void {
  const readers = [...waiting];
  waiting.clear();
  for (const draw of readers) draw();
}

function drawSoon(draw: Reader): void {
  if (waiting.size === 0) queueMicrotask(drawAll);
  waiting.add(draw);
}

const RUN = Symbol('run');
type Motion = { [RUN]: () => Run };

function isMotion(value: unknown): value is Motion {
  return typeof value === 'object' && value !== null && RUN in value;
}

class Mutable<T> {
  #held: T;
  #run: Run | null = null;
  readonly #readers = new Set<Reader>();

  constructor(initial: T) {
    this.#held = initial;
  }

  get(): T {
    reading?.add(this);
    return this.#held;
  }

  /** Sets a value, or starts a motion from the one it has. What was running ends unfinished. */
  set(next: T | Motion): void {
    const before = this.#run;
    this.#run = null;
    if (before !== null && before.isOver !== true) before.end?.(false);
    if (isMotion(next)) this.#start(next[RUN](), before);
    else this.#put(next);
  }

  get value(): T {
    return this.get();
  }

  set value(next: T | Motion) {
    this.set(next);
  }

  tell(reader: Reader): () => void {
    this.#readers.add(reader);
    return () => {
      this.#readers.delete(reader);
    };
  }

  #put(next: T): void {
    if (Object.is(this.#held, next)) return;
    this.#held = next;
    for (const reader of this.#readers) drawSoon(reader);
  }

  #start(run: Run, before: Run | null): void {
    if (this.#held === run.at && !run.whole) {
      run.end?.(true);
      return;
    }
    const now = performance.now();
    run.begin(Number(this.#held), now, before);
    this.#run = run;
    const frame = (time: number): void => {
      if (this.#run !== run) return;
      run.isOver = run.step(time);
      this.#put(run.at as T);
      if (run.isOver) run.end?.(true);
      else requestAnimationFrame(frame);
    };
    frame(now);
  }
}

export type SharedValue<T> = Mutable<T>;

export function makeMutable<T>(initial: T): Mutable<T> {
  return new Mutable(initial);
}

/** Stops a value where it is. */
export function cancelAnimation(value: Mutable<number>): void {
  value.set(value.get());
}

export function useSharedValue<T>(initial: T): Mutable<T> {
  const [value] = useState(() => new Mutable(initial));
  useEffect(
    () => () => {
      cancelAnimation(value as Mutable<number>);
    },
    [value],
  );
  return value;
}

// Curves.

type Curve = (share: number) => number;
type Points = readonly [x1: number, y1: number, x2: number, y2: number];

/** How often the search for a curve's place halves its range: closer than a pixel of any screen. */
const HALVINGS = 24;

/** The curve of CSS `cubic-bezier`: how far a motion is at a share of its time. */
function bezier(...[x1, y1, x2, y2]: Points): Curve {
  const on = (first: number, second: number, t: number): number =>
    ((1 - 3 * second + 3 * first) * t + 3 * second - 6 * first) * t * t + 3 * first * t;
  return (share) => {
    if (share <= 0 || share >= 1) return share <= 0 ? 0 : 1;
    let [low, high] = [0, 1];
    for (let halving = 0; halving < HALVINGS; halving += 1) {
      const middle = (low + high) / 2;
      if (on(x1, x2, middle) < share) low = middle;
      else high = middle;
    }
    return on(y1, y2, (low + high) / 2);
  };
}

/** The curve of a motion that names none: it starts and ends slowly. */
const inOut: Curve = (share) => (share < 0.5 ? 2 * share ** 2 : 1 - 2 * (1 - share) ** 2);

export const Easing = { linear: (share: number): number => share, bezier, bezierFn: bezier };

/** A curve for a CSS transition. */
export function cubicBezier(...points: Points): string {
  return `cubic-bezier(${points.join(', ')})`;
}

/** Whether a motion shortens itself. None here does: every preset has chosen its form already. */
export const ReduceMotion = { System: 'system', Always: 'always', Never: 'never' } as const;
type Reduce = (typeof ReduceMotion)[keyof typeof ReduceMotion];

export function useReducedMotion(): boolean {
  const [atStart] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  return atStart;
}

// Motions.

const motion = (run: () => Run): Motion => ({ [RUN]: run });

export function withTiming(
  to: number,
  { duration, easing = inOut }: { duration: number; easing?: Curve },
  end?: Finished,
): Motion {
  return motion(() => {
    const timing = { to, from: to, since: 0 };
    const run: Run = {
      at: to,
      whole: false,
      end,
      timing,
      begin: (from, now, before) => {
        // The same motion asked for again goes on.
        const earlier = before?.timing;
        const goesOn = earlier?.to === to && earlier.since > 0;
        timing.from = goesOn ? earlier.from : from;
        timing.since = goesOn ? earlier.since : now;
        run.at = from;
      },
      step: (now) => {
        const share = duration <= 0 ? 1 : Math.max(0, now - timing.since) / duration;
        run.at = share >= 1 ? to : timing.from + (to - timing.from) * easing(share);
        if (share < 1) return false;
        timing.since = 0;
        return true;
      },
    };
    return run;
  });
}

/** The share of its first energy at which a spring stands still. */
const SPRING_RESTS = 6e-9;
/** The longest step of a spring: a page that was not drawn for a while does not jump. */
const SPRING_STEP_MS = 64;

export function withSpring(
  to: number,
  { damping, stiffness, mass }: { damping: number; stiffness: number; mass: number },
  end?: Finished,
): Motion {
  return motion(() => {
    const own = Math.sqrt(stiffness / mass);
    const ratio = Math.min(damping / (2 * Math.sqrt(stiffness * mass)), 1);
    const beat = own * Math.sqrt(1 - ratio ** 2);
    const energyOf = (away: number, speed: number): number =>
      (stiffness * away ** 2 + mass * speed ** 2) / 2;
    let last = 0;
    const spring = { to, energy: 0 };
    const run: Run = {
      at: to,
      whole: false,
      end,
      spring,
      speed: 0,
      begin: (from, now, before) => {
        last = now;
        run.at = from;
        const speed = before?.speed ?? 0;
        // A push away from where it goes is let go.
        run.speed = speed * (to - from) < 0 ? 0 : speed;
        spring.energy = before?.spring?.to === to ? before.spring.energy : energyOf(from - to, 0);
      },
      step: (now) => {
        const passed = Math.min(Math.max(now - last, 0), SPRING_STEP_MS) / 1000;
        last = now;
        const away = run.at - to;
        const push = (run.speed ?? 0) + ratio * own * away;
        const fades = Math.exp(-ratio * own * passed);
        if (beat > 0) {
          const [sin, cos] = [Math.sin(beat * passed), Math.cos(beat * passed)];
          const left = fades * ((push / beat) * sin + away * cos);
          run.at = to + left;
          run.speed = fades * (push * cos - beat * away * sin) - ratio * own * left;
        } else {
          run.at = to + fades * (away + push * passed);
          run.speed = fades * (push - own * (away + push * passed));
        }
        if (energyOf(run.at - to, run.speed) > spring.energy * SPRING_RESTS) return false;
        run.at = to;
        run.speed = 0;
        return true;
      },
    };
    return run;
  });
}

export function withDelay(ms: number, next: Motion): Motion {
  return motion(() => {
    const run = next[RUN]();
    let since = 0;
    let earlier: Run | null = null;
    let started = false;
    const delay: Run = {
      at: run.at,
      whole: true,
      end: (finished) => run.end?.(finished),
      begin: (from, now, before) => {
        since = now;
        earlier = before;
        delay.at = from;
      },
      step: (now) => {
        if (!started) {
          if (now - since < ms) return false;
          run.begin(delay.at, now, earlier);
          started = true;
        }
        const isOver = run.step(now);
        delay.at = run.at;
        return isOver;
      },
    };
    return delay;
  });
}

export function withSequence(first: Motion | Reduce, ...others: Motion[]): Motion {
  return motion(() => {
    const runs = [...(isMotion(first) ? [first] : []), ...others].map((each) => each[RUN]());
    let index = 0;
    const sequence: Run = {
      at: runs[0]?.at ?? 0,
      whole: true,
      end: (finished) => {
        if (!finished) for (const run of runs.slice(index)) run.end?.(false);
      },
      begin: (from, now, before) => {
        index = 0;
        runs[0]?.begin(from, now, before);
      },
      step: (now) => {
        const run = runs[index];
        if (run === undefined) return true;
        const isOver = run.step(now);
        sequence.at = run.at;
        if (!isOver) return false;
        run.end?.(true);
        index += 1;
        runs[index]?.begin(run.at, now, run);
        return index >= runs.length;
      },
    };
    return sequence;
  });
}

/** Again and again from where it began; `times` below zero is without end. */
export function withRepeat(each: Motion, times: number, _reverse?: false, end?: Finished): Motion {
  return motion(() => {
    const run = each[RUN]();
    let start = 0;
    let played = 0;
    const repeat: Run = {
      at: run.at,
      whole: true,
      end: (finished) => {
        end?.(finished);
        if (!finished) run.end?.(false);
      },
      begin: (from, now, before) => {
        start = from;
        run.begin(from, now, before);
      },
      step: (now) => {
        const isOver = run.step(now);
        repeat.at = run.at;
        if (!isOver) return false;
        run.end?.(true);
        played += 1;
        if (times > 0 && played >= times) return true;
        run.begin(start, now, null);
        return false;
      },
    };
    return repeat;
  });
}

// Drawing.

type Look = Record<string, unknown>;
type Updater = () => Look;
const LIVE = Symbol('live');
type Live = { [LIVE]: Updater };
type Style = Look | Live | null | undefined | false | readonly Style[];

const isLive = (style: Look | Live): style is Live => LIVE in style;

/** A style that is worked out again whenever a value it reads changes. */
export function useAnimatedStyle(updater: Updater): Live {
  return useMemo(() => ({ [LIVE]: updater }), [updater]);
}

export const useAnimatedProps = useAnimatedStyle;

function partsOf(style: Style): readonly (Look | Live)[] {
  if (style === null || style === undefined || style === false) return [];
  return Array.isArray(style)
    ? (style as readonly Style[]).flatMap(partsOf)
    : [style as Look | Live];
}

/** The transition of a style as CSS writes it: times in milliseconds, several joined by commas. */
function cssOf(name: string, value: unknown): unknown {
  if (!name.startsWith('transition')) return value;
  const all = Array.isArray(value) ? (value as unknown[]) : [value];
  return all
    .map((each) => (typeof each === 'number' ? `${String(each)}ms` : String(each)))
    .join(', ');
}

/** The whole style as it is now, and the names of what may change without a render. */
function lookOf(parts: readonly (Look | Live)[]): { look: Look; moving: ReadonlySet<string> } {
  const look: Look = {};
  const moving = new Set<string>();
  for (const part of parts) {
    const live = isLive(part);
    for (const [name, value] of Object.entries(live ? part[LIVE]() : part)) {
      const moves = value instanceof Mutable;
      look[name] = cssOf(name, moves ? (value as Mutable<unknown>).get() : value);
      if (live || moves) moving.add(name);
      else moving.delete(name);
    }
  }
  return { look, moving };
}

const hasTransition = (part: Look): boolean =>
  Object.keys(part).some((name) => name.startsWith('transition'));

/** A part as a view takes it. One that stands still stays itself: the page has a class for it. */
const drawn = (part: Look | Live): Look =>
  hasMoving([part]) || hasTransition(part) ? lookOf([part]).look : part;

const hasMoving = (parts: readonly (Look | Live)[]): boolean =>
  parts.some((part) => isLive(part) || Object.values(part).some((each) => each instanceof Mutable));

// react-native-web's own way from a style to the page's: the class names, then the inline style.
const toPage = StyleSheet as unknown as (
  style: Look,
) => [string, Record<string, string> | undefined];

/** What a view of the page and a shape of react-native-svg have to be written to. */
type Target = HTMLElement | { setNativeProps: (props: Look) => void };

/** What each element was last given by hand, so what a style no longer has is taken off again. */
const given = new WeakMap<Target, Record<string, string>>();

function writeStyle(target: Target, look: Look): void {
  if ('setNativeProps' in target) {
    target.setNativeProps({ style: look });
    return;
  }
  const css = toPage(look)[1] ?? {};
  const gone = Object.keys(given.get(target) ?? {}).filter((name) => !(name in css));
  for (const name of gone) Reflect.set(target.style, name, '');
  Object.assign(target.style, css);
  given.set(target, css);
}

function writeProps(target: Target, props: Look): void {
  if ('setNativeProps' in target) {
    // A shape of react-native-svg reads its props out of a style.
    target.setNativeProps({ style: props });
    return;
  }
  for (const [name, value] of Object.entries(props)) target.setAttribute(name, String(value));
}

/** Writes the moving part of `parts` now and each time a value it reads changes, until it is let go. */
function follow(
  parts: readonly (Look | Live)[],
  target: () => Target | null,
  write: (target: Target, look: Look) => void,
): () => void {
  let letGo: (() => void)[] = [];
  let read = new Set<Mutable<unknown>>();
  const draw = (): void => {
    const node = target();
    if (node === null) return;
    const before = reading;
    const now = new Set<Mutable<unknown>>();
    reading = now;
    const { look, moving } = lookOf(parts);
    reading = before;
    write(node, Object.fromEntries(Object.entries(look).filter(([name]) => moving.has(name))));
    // What it reads seldom changes from one time to the next.
    if (now.size === read.size && [...now].every((value) => read.has(value))) return;
    for (const stop of letGo) stop();
    letGo = [...now].map((value) => value.tell(draw));
    read = now;
  };
  draw();
  return () => {
    for (const stop of letGo) stop();
    waiting.delete(draw);
  };
}

type AnimatedProps = { style?: Style; animatedProps?: Live; ref?: Ref<unknown> } & Look;

function createAnimatedComponent(Component: ComponentType<never>): ComponentType<never> {
  const Inner = Component as unknown as ComponentType<Look>;
  function AnimatedComponent({ style, animatedProps, ref, ...rest }: AnimatedProps): JSX.Element {
    const target = useRef<Target | null>(null);
    const attach = useCallback(
      (node: Target | null): void => {
        target.current = node;
        if (typeof ref === 'function') ref(node);
        else if (ref !== null && ref !== undefined) ref.current = node;
      },
      [ref],
    );
    useLayoutEffect(() => {
      const parts = partsOf(style);
      return hasMoving(parts) ? follow(parts, () => target.current, writeStyle) : undefined;
    }, [style]);
    useLayoutEffect(
      () =>
        animatedProps === undefined
          ? undefined
          : follow([animatedProps], () => target.current, writeProps),
      [animatedProps],
    );
    const props = animatedProps === undefined ? {} : animatedProps[LIVE]();
    return (
      <Inner
        {...rest}
        {...props}
        {...(style === undefined ? {} : { style: partsOf(style).map(drawn) })}
        ref={attach}
      />
    );
  }
  return AnimatedComponent as ComponentType<never>;
}

const Animated = {
  View: createAnimatedComponent(View),
  ScrollView: createAnimatedComponent(ScrollView),
  createAnimatedComponent,
};

export default Animated;

// Scrolling.

/** A ref that is called with what it refers to, and holds it. */
export function useAnimatedRef<T>(): ((node: T | null) => void) & { current: T | null } {
  const [ref] = useState(() => {
    const own = (node: T | null): void => {
      made.current = node;
    };
    const made = Object.assign(own, { current: null as T | null });
    return made;
  });
  return ref;
}

export function useAnimatedScrollHandler(
  handler: (event: NativeScrollEvent) => void,
): (event: NativeSyntheticEvent<NativeScrollEvent>) => void {
  return useCallback(
    (event) => {
      handler(event.nativeEvent);
    },
    [handler],
  );
}

/** Follows the offset of a list that can be pulled, and no page of the web runs a pull. */
export function useScrollOffset(_scroller: unknown, offset?: Mutable<number>): Mutable<number> {
  const own = useSharedValue(0);
  return offset ?? own;
}

// Threads: a page has one. What asks for the other comes when it would there.

export function isWorkletFunction(value: unknown): boolean {
  return typeof value === 'function';
}

export function scheduleOnRN<A extends unknown[]>(run: (...args: A) => void, ...args: A): void {
  queueMicrotask(() => {
    run(...args);
  });
}

export function scheduleOnUI<A extends unknown[]>(run: (...args: A) => void, ...args: A): void {
  requestAnimationFrame(() => {
    run(...args);
  });
}
