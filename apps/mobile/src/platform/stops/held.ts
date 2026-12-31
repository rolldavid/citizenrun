// A browser scrolls on for as long as a trackpad's flick runs out, and says nowhere which of its events
// a finger made. This tells them apart by their speed: a flick leads to the next step, what is left of
// it is let go, and whatever a reader does next counts at once (the landing's stops.test.ts). Times in milliseconds.
import type { StopPlaces } from './types';

type Way = 1 | -1;

/** Faster than this, in points a millisecond, a push is a flick; slower the page goes with the fingers. */
const FLICK = 0.75;
/**
 * The speed is taken over about this long, so events that come late or in a bunch do not count as a
 * push, and is held against the speed over the longer time.
 */
const OVER = 40;
const LONG = 100;
const LEAST_GAP = 1;
const FRAME = 8;
const MOST_GAP = 100;
/**
 * The wheel is quiet only while the page could hear it. A busy page takes the events of one flick late
 * and in a few heaps, with long gaps between them that are its own: so a gap counts by the frames that
 * were drawn in it, and each of them for no more than this.
 */
const HEARD = 20;
/** The turns of a wheel come one by one; a trackpad's events come closer together than this. */
const APART = 70;
/** One turn this long goes to the next step, and so does the third of the short ones. */
const TURN = 48;
const SHORT_TURN = 4;
const TURNS = 3;
/** After this long without an event the next one is a new push, and after LATER in any case. */
const PAUSE = 150;
const LAST_PAUSE = 300;
const LATER = 400;
const FAR_APART = 700;
/** The end of a flick comes in events of a point or two. */
const LAST = 2;
/** A flick has run out this far before faster events can be the next one. */
const FALLEN = 0.5;
const FASTER = 1.5;
const FASTER_BY = 0.3;
const SLOWER = 5;
/** A touch is a gap at least this long, and an event after it with this share of the speed before. */
const TOUCH = 45;
const DIP = 0.08;
/** Fingers that go on as fast as before for this long want the next step too. */
const STEADY = 300;
const AS_FAST = 0.85;

/** How hard the page is drawn to its step, a second; it comes to rest there without passing it. */
const PULL = 11;
/** The next step may be asked for once this much of the way, at most, is left. */
const NEAR = 0.35;
const REST = 0.5;
/** A page that is this near a step stands there; a browser rounds where it is sent to. */
const THERE = 2;
const LONGEST_FRAME = 64;
const FIRST_FRAME = 16;

export type HeldScroll = {
  /** What a turn of the wheel or a move on a trackpad does, by `delta` points at `time`. */
  push(delta: number, time: number): void;
  /** Goes on to the step it is on the way to, and hears that the wheel is quiet. */
  frame(time: number): void;
  /** The page was scrolled to `at` by something else: a key, the scroll bar, a link. */
  moved(at: number): void;
  /** Leaves the page where it is. */
  stop(): void;
  /** Where the page is, and whether it still goes by itself. */
  readonly at: number;
  readonly isGoing: boolean;
  /** Whether it still needs the frames: it goes, or the wheel has not been quiet for long. */
  readonly isAwake: boolean;
};

/** The number of the step that stands with the page at `at`, seen from the way it came. */
export function standingAt({ at: stops, down, up }: StopPlaces, at: number, way: 1 | -1): number {
  const there = stops.findIndex((stop) => Math.abs(stop - at) <= THERE);
  if (there >= 0) return there;
  return (way > 0 ? down : up).filter((edge) => at > edge).length;
}

export function holdScroll(places: StopPlaces, end: () => number, start: number): HeldScroll {
  let at = start;
  /** The last direction the page went in: on the way up a step stands from another place on. */
  let cameFrom: Way = 1;

  let way: Way = 1;
  let last = -Infinity;
  /** How long the page has heard nothing since the last event, and until when that is counted. */
  let quiet = Infinity;
  let heard = -Infinity;
  let speed = 0;
  /** The same of the newest event alone. */
  let newest = 0;
  let trend = 0;
  /** The least of it since the flick began to run out. */
  let ebb = 0;
  let peak = 0;
  let hasFallen = false;
  let steady = { speed: 0, since: 0 };
  /** How many events of this push came as close together as a trackpad's. */
  let close = 0;
  let turns = 0;
  /** This push has led to its step. */
  let hasLed = false;
  let base = 0;

  let going: {
    to: number;
    index: number;
    from: number;
    speed: number;
    time: number | null;
  } | null = null;

  const standing = (): number => standingAt(places, at, cameFrom);
  const nextOf = (): number | null => {
    for (let index = base + way; ; index += way) {
      const stop = places.at[index];
      if (stop === undefined) return null;
      if ((stop - at) * way > THERE) return index;
    }
  };
  const isNear = (): boolean =>
    going === null || Math.abs(going.to - at) <= NEAR * Math.abs(going.to - going.from);

  /**
   * True when an event after this much `rest` is not what is left of the same push. Its points came in
   * `gap`, the time since the event before.
   */
  const isNewPush = (size: number, gap: number, rest: number): boolean => {
    if (rest >= LATER) return true;
    if (!hasLed) return rest >= PAUSE;
    // Fingers on the pad end what is left of a flick, and set out slowly themselves.
    if (rest >= TOUCH && trend > FLICK && size / gap < DIP * trend) return true;
    if (rest < APART) return false;
    if (close < 2) return isNear();
    if (rest >= (size <= LAST ? LAST_PAUSE : PAUSE)) {
      // A browser that was busy sends the rest of a flick late, and about as fast as it was.
      const fast = Math.max(speed, newest);
      return size / gap > FASTER * fast + FASTER_BY || size / gap < fast / SLOWER;
    }
    return false;
  };

  const listen = (time: number): void => {
    quiet += Math.min(HEARD, Math.max(0, time - heard));
    heard = Math.max(heard, time);
  };

  const begin = (time: number): void => {
    base = going?.index ?? standing();
    peak = 0;
    hasFallen = false;
    steady = { speed: 0, since: time };
    hasLed = false;
  };

  const move = (to: number): void => {
    const next = Math.min(end(), Math.max(0, to));
    if (next !== at) cameFrom = next > at ? 1 : -1;
    at = next;
  };

  const lead = (): boolean => {
    const index = nextOf();
    const to = index === null ? undefined : places.at[index];
    if (index === null || to === undefined) return false;
    const most = PULL * Math.abs(to - at);
    const now = going === null ? speed * way * 1000 : going.speed;
    going = {
      to,
      index,
      from: at,
      speed: Math.min(most, Math.max(-most, now)),
      time: going?.time ?? null,
    };
    hasLed = true;
    turns = 0;
    return true;
  };

  return {
    push(delta, time) {
      if (delta === 0) return;
      const size = Math.abs(delta);
      const gap = time - last;
      listen(time);
      const rest = Math.min(gap, quiet);
      quiet = 0;
      // What the page did not hear brought points all the while; a rest brought none.
      const lasted = Math.max(LEAST_GAP, Math.min(MOST_GAP, gap), hasLed ? gap - rest : 0);
      const now = size / lasted;
      last = time;
      const turned = delta * way < 0;
      way = delta > 0 ? 1 : -1;
      if (turned || gap > FAR_APART) turns = 0;
      if (turned || isNewPush(size, gap, rest)) {
        begin(time);
        speed = 0;
        trend = 0;
        close = 0;
      }
      if (rest < APART) close += 1;
      speed += (now - speed) * (1 - Math.exp(-lasted / OVER));
      trend += (now - trend) * (1 - Math.exp(-lasted / LONG));
      newest = size / Math.max(FRAME, gap);
      peak = Math.max(peak, speed);
      hasFallen ||= hasLed && speed <= FALLEN * peak;
      ebb = hasFallen ? Math.min(ebb, trend) : trend;
      if (hasFallen && speed > FASTER * ebb + FASTER_BY) begin(time);
      if (speed < steady.speed * AS_FAST || speed > steady.speed / AS_FAST) {
        steady = { speed, since: time };
      }
      if (hasLed) {
        if (time - steady.since < STEADY || speed < FLICK || !isNear()) return;
        base = going?.index ?? standing();
        steady = { speed, since: time };
        lead();
        return;
      }
      const isTurn = rest >= APART;
      if (!isTurn) turns = 0;
      else if (size >= SHORT_TURN) turns += 1;
      const isFlick = speed >= FLICK || (isTurn && size >= TURN) || turns >= TURNS;
      if (isFlick && lead()) return;
      // On its way to a step the page gives way to slow fingers only when they go the other way.
      if (going !== null && (going.to - at) * way > 0) return;
      going = null;
      move(at + delta);
    },
    frame(time) {
      listen(time);
      if (going === null) return;
      const dt =
        Math.min(LONGEST_FRAME, Math.max(0, time - (going.time ?? time - FIRST_FRAME))) / 1000;
      const far = at - going.to;
      const rate = going.speed + PULL * far;
      const left = Math.exp(-PULL * dt);
      const next = (far + rate * dt) * left;
      going.speed = (rate - PULL * (far + rate * dt)) * left;
      going.time = time;
      if (Math.abs(next) > REST) {
        move(going.to + next);
        return;
      }
      move(going.to);
      going = null;
    },
    moved(to) {
      going = null;
      move(to);
    },
    stop() {
      going = null;
    },
    get at() {
      return at;
    },
    get isGoing() {
      return going !== null;
    },
    get isAwake() {
      return going !== null || quiet < LATER;
    },
  };
}
