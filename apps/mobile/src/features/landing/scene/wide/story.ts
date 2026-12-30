// How the wide scene goes on. Three clocks: the camera is led by the scroll; the act changes the scene
// from one step to the next, one at a time and to its end; and what a step does by itself is played
// once. None of them moves against the direction in which the reader last scrolled.
import { between, clamp } from './curves';
import type { WidePlace, WidePlan } from './plan';

export type WideStory = {
  /** The act: a whole number is a step that stands. */
  act: number;
  /** The camera's place in the story, its speed and where the scroll leads it. */
  camera: number;
  speed: number;
  goal: number;
  direction: 1 | -1;
  /** The farthest place in the scroll in that direction. */
  farthest: number;
  /** Seconds since the last scroll. */
  idle: number;
  /** The place in the scroll, in windows. */
  at: number;
  /** Seconds each place has played by itself. */
  own: Record<WidePlace, number>;
  /** How far the words of the first step have come, and seconds since the page opened. */
  first: number;
  opened: number;
  /** The pointer, and how far the scene has followed it. */
  x: number;
  y: number;
};
export type Pointer = { x: number; y: number };

/** Seconds of the way into each place, going down and up, and of what each does by itself. */
export const DOWN: Readonly<Record<WidePlace, number>> = [1, 1.35, 0.62, 0.85, 0.85, 0.84, 0.3];
const UP: Readonly<Record<WidePlace, number>> = [1, 0.5, 0.42, 0.5, 0.42, 0.42, 0.24];
export const OWN: Readonly<Record<WidePlace, number>> = [0, 0, 0.78, 0, 1.5, 1.05, 0];
/** The first step waits here until the camera is this near. */
const GATE = 0.6 / 1.35;
const NEAR = 0.93;
/** The share of a way after which the reader has set out on it. */
const BEGUN = 0.12;
const PAUSE = 0.16;
/** Only so much the other way is a change of direction. */
const TREMBLE = 0.03;
const LEAP = 1.9;
const OPENING = 3.2;
const SMALL = 1e-6;

const placeAt = (plan: WidePlan, index: number): WidePlace => plan.places[index] ?? 6;

/** The place in the story that `at` leads to. */
export function leadTo(plan: WidePlan, at: number): number {
  for (let index = 1; index < plan.marks.length; index += 1) {
    const [from, start] = plan.marks[index - 1] ?? [0, 0];
    const [to, stop] = plan.marks[index] ?? [0, 0];
    if (at <= to) return between(start, stop, clamp((at - from) / (to - from)));
  }
  return plan.last + 1;
}

/** The act the reader has reached, seen from the way they are going. */
function reached({ last, end }: WidePlan, goal: number, at: number, direction: 1 | -1): number {
  const isDown = direction > 0;
  if (goal > last - SMALL && at > end - 1.3) {
    return at > end - (isDown ? 1.06 : 1) ? last + 1 : last;
  }
  if (goal <= 0.5) return 0;
  if (goal < 1) return isDown ? (goal > 0.53 ? 1 : 0) : goal < 0.97 ? 0 : 1;
  const whole = Math.floor(goal + SMALL);
  const part = goal - whole;
  if (isDown) return part > BEGUN ? whole + 1 : whole;
  return part > 0 && part < 1 - BEGUN ? whole : Math.ceil(goal - SMALL);
}

/** In a pause the camera ends the way it is on; the hero and the end stay with the scroll. */
function settled({ last }: WidePlan, goal: number, direction: 1 | -1): number {
  if (goal <= 0.5 || goal >= last) return goal;
  const from = goal < 1 ? 0.5 : Math.floor(goal + SMALL);
  const to = goal < 1 ? 1 : from + 1;
  const part = (goal - from) / (to - from);
  if (direction > 0) return part > BEGUN ? to : goal;
  return part > 0 && part < 1 - BEGUN ? from : goal;
}

/** The story as it stands at a place, at once: a link, a new window, a leap over more than a step. */
export function standWide(plan: WidePlan, at: number, held: WideStory | null): WideStory {
  const direction = held !== null && at < held.at ? -1 : 1;
  const goal = settled(plan, leadTo(plan, at), direction);
  const act = reached(plan, goal, at, direction);
  const own = { ...OWN };
  plan.places.forEach((place, index) => {
    if (act < index) own[place] = 0;
  });
  return {
    act,
    camera: act === 1 ? Math.max(goal, NEAR) : goal,
    speed: 0,
    goal,
    direction,
    farthest: at,
    idle: 0,
    at,
    own,
    first: at > 0.6 ? 1 : 0,
    opened: held?.opened ?? (at > 0.6 ? OPENING : 0),
    x: held?.x ?? 0,
    y: held?.y ?? 0,
  };
}

/** Takes the act on by `dt`: one at a time, to its end, and faster when the reader is steps ahead. */
function playAct(plan: WidePlan, story: WideStory, target: number, dt: number): void {
  const { act, own } = story;
  if (target === act) return;
  const isUp = target > act;
  const next = isUp ? Math.floor(act + SMALL) + 1 : Math.ceil(act - SMALL);
  const place = placeAt(plan, next);
  const hurry = Math.abs(target - act) > 1 ? 2.6 : 1;
  let now = act + (isUp ? dt / DOWN[place] : -dt / UP[place]) * hurry;
  if (isUp && next === 1 && story.camera < NEAR - 0.004) now = Math.min(now, Math.max(act, GATE));
  if (Math.abs(now - Math.round(now)) < SMALL) now = Math.round(now);
  now = isUp ? Math.min(now, next, target) : Math.max(now, next - 1, target);
  // A step is played when it is entered from above; from below it stands as it ended.
  if (isUp && act === next - 1) own[place] = 0;
  const under = placeAt(plan, next - 1);
  if (!isUp && act === next) own[under] = OWN[under];
  story.act = now;
}

/** The camera goes after its goal without a jerk and never past it. */
function followGoal(story: WideStory, want: number, dt: number): void {
  const way = want - story.camera;
  if (Math.abs(way) <= 1e-4) {
    story.speed = 0;
    return;
  }
  const most = (story.camera < 1 ? 0.62 : 1) * (1 + Math.max(0, Math.abs(way) - 0.6) * 5) * 0.2;
  const pull = 10;
  const x = pull * dt;
  const fade = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = clamp(-way, -most, most);
  const push = (story.speed + pull * change) * dt;
  let speed = (story.speed - pull * push) * fade;
  let now = story.camera - change + (change + push) * fade;
  if (way * (now - want) > 0) [now, speed] = [want, 0];
  if ((now - story.camera) * way < 0) [now, speed] = [story.camera, 0];
  story.speed = speed;
  story.camera = Math.abs(want - now) < 2e-4 ? want : now;
}

/**
 * Takes the story on by `dt` seconds for the scroll at `at`. Answers whether there is something new to
 * draw. `story` is changed in place: it goes on sixty times a second.
 */
export function goOnWide(
  plan: WidePlan,
  story: WideStory,
  at: number,
  dt: number,
  pointer: Pointer,
): boolean {
  const before = { ...story, own: { ...story.own } };
  if (Math.abs(at - story.at) > LEAP) {
    Object.assign(story, standWide(plan, at, story));
    return true;
  }
  story.idle = at === story.at ? story.idle + dt : 0;
  story.at = at;
  if ((at - story.farthest) * story.direction > 0) story.farthest = at;
  else if ((story.farthest - at) * story.direction > TREMBLE) {
    story.direction = story.direction > 0 ? -1 : 1;
    story.farthest = at;
  }
  const { direction } = story;
  const led = leadTo(plan, at);
  story.goal = direction > 0 ? Math.max(story.goal, led) : Math.min(story.goal, led);
  if (story.idle > PAUSE) story.goal = settled(plan, story.goal, direction);

  playAct(plan, story, reached(plan, story.goal, at, direction), dt);
  const near = Math.round(story.act);
  for (const index of [near, near - 1]) {
    const place = placeAt(plan, index);
    if (index <= 0 || story.act < index || story.own[place] >= OWN[place]) continue;
    story.own[place] = Math.min(OWN[place], story.own[place] + dt * (story.act > index ? 3 : 1));
  }
  const isGated = story.act > GATE && story.act <= 1;
  followGoal(story, isGated ? Math.max(story.goal, NEAR) : story.goal, dt);
  story.first = clamp(story.first + (at > (direction > 0 ? 0.6 : 0.56) ? dt : -dt) / 0.45);
  if (story.opened < OPENING) story.opened += dt;
  const ease = 1 - Math.exp(-5 * dt);
  for (const axis of ['x', 'y'] as const) {
    const way = pointer[axis] - story[axis];
    if (Math.abs(way) > 1e-3) story[axis] += way * ease;
  }
  return (
    before.act !== story.act ||
    before.camera !== story.camera ||
    before.at !== story.at ||
    before.first !== story.first ||
    before.opened !== story.opened ||
    before.x !== story.x ||
    before.y !== story.y ||
    plan.places.some((place) => before.own[place] !== story.own[place])
  );
}

/** How far something has come that lasts from `from` to `to` seconds after the reader set out for `place`. */
export function secondsInto(plan: WidePlan, act: number, place: WidePlace): number {
  const index = plan.places.indexOf(place);
  return index < 0 ? -1 : (act - (index - 1)) * DOWN[place];
}

/** Seconds since the reader left `place` for the next one. */
export function secondsAfter(plan: WidePlan, act: number, place: WidePlace): number {
  const index = plan.places.indexOf(place);
  return index < 0 ? -1 : (act - index) * DOWN[placeAt(plan, index + 1)];
}
