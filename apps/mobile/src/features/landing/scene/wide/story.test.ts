import { describe, expect, it } from 'vitest';

import { stageIn } from '../../components/stage';
import type { Stage } from '../../components/stage';
import { quietOn } from '../quiet';

import { wideFrameOf } from './frame';
import type { WideFrame } from './frame';
import { widePlanOf, wideRouteOf } from './plan';
import type { WidePlan } from './plan';
import { goOnWide, OWN, standWide } from './story';
import type { WideStory } from './story';

const FPS = 60;
const STILL = { x: 0, y: 0 };
const LETTERS = 9;
const OPEN = [
  { name: 'all of it', open: { dms: true, rooms: true, activity: true } },
  { name: 'direct messages alone', open: { dms: true, rooms: false, activity: true } },
  { name: 'no chats', open: { dms: false, rooms: false, activity: true } },
  { name: 'no activity', open: { dms: true, rooms: true, activity: false } },
  { name: 'neither', open: { dms: false, rooms: false, activity: false } },
] as const;

function stageOf(width: number, height: number): Stage {
  const stage = stageIn(width, height);
  if (stage === null) throw new Error('no room for the stage');
  return stage;
}
const STAGE = stageOf(1440, 900);
const QUIET = quietOn(STAGE, { y: 247, width: 560, height: 72 });

type Seen = { at: number; story: WideStory; frame: WideFrame };
/** Plays a scroll: `where` answers its place at a second. */
function play(plan: WidePlan, seconds: number, where: (time: number) => number): Seen[] {
  const story = standWide(plan, where(0), null);
  const seen: Seen[] = [];
  for (let tick = 1; tick <= seconds * FPS; tick += 1) {
    const at = where(tick / FPS);
    goOnWide(plan, story, at, 1 / FPS, STILL);
    seen.push({
      at,
      story: structuredClone(story),
      frame: wideFrameOf(plan, story, STAGE, LETTERS, QUIET),
    });
  }
  return seen;
}
const lastOf = (seen: readonly Seen[]): Seen => {
  const last = seen.at(-1);
  if (last === undefined) throw new Error('nothing was played');
  return last;
};
const shown = ({ parts }: WideFrame, ids: readonly string[]): string[] =>
  ids.filter((id) => (parts[id]?.o ?? 0) > 0.02);
const PLATES = ['tilePlate', 'pagePlate', 'rowPlate', 'roomPlate'];

const HEIGHT = 900;
/** Ways to scroll without a rest: how far each step goes, in points, and how long after the last. */
const SCROLLS = [
  { by: 'the turns of a wheel', step: 120, wait: 0.33 },
  { by: 'the small quick steps of a trackpad', step: 6, wait: 1 / 60 },
];
type Rest = { place: number; still: number; words: number; onward: number };
/**
 * For each step, in points of such a scroll: how far it goes while the step stands and nothing moves
 * by itself any more, how far while its words are read, and how far a reader still has to go who has
 * waited until it stood.
 */
function restsOf(plan: WidePlan, step: number, wait: number): Rest[] {
  const ticks = Math.max(1, Math.round(wait * FPS));
  const seconds = ((plan.end * HEIGHT) / step) * wait;
  const seen = play(plan, seconds, (time) => (Math.floor((time * FPS) / ticks) * step) / HEIGHT);
  return plan.places.slice(1, -1).map((place, index) => {
    const stands = seen.filter(
      ({ story }) => story.act === index + 1 && story.own[place] >= OWN[place],
    );
    const said = seen.filter(({ frame }) => (frame.parts[`words${String(place)}1`]?.o ?? 0) > 0.5);
    const length = (all: readonly Seen[]): number =>
      Math.round(((all.at(-1)?.at ?? 0) - (all[0]?.at ?? 0)) * HEIGHT);
    // From above a step begins where the one before it ends, and it has ended where the next begins.
    const begun = (act: number): number =>
      seen.find(({ story }) => story.act > act)?.at ?? plan.end;
    const onward = Math.round((begun(index + 1) - begun(index)) * HEIGHT);
    return { place, still: length(stands), words: length(said), onward };
  });
}

/** Ways to read the page: how far a push goes, in windows, and the pause after it, in seconds. */
const PUSHES = [
  [0.12, 0.35],
  [0.25, 0.6],
  [0.4, 1.2],
  [0.6, 2.5],
  [0.02, 0],
] as const;
const CASES = PUSHES.flatMap(([push, pause]) => [
  { push, pause, way: 1 },
  { push, pause, way: -1 },
]);
/** Where such a reader is at a second: each push goes at an even pace. */
function pushed(length: number, push: number, pause: number, way: number) {
  const one = push * 0.6 + pause;
  const seconds = Math.ceil(length / push) * one + 1;
  const where = (time: number): number => {
    const whole = Math.floor(time / one);
    const gone = Math.min(
      length,
      push * (whole + Math.min(1, (time - whole * one) / (push * 0.6))),
    );
    return way > 0 ? gone : length - gone;
  };
  return { seconds, where };
}

describe('the stage', () => {
  it('is only in a window that is wide and high enough, and stands in its middle', () => {
    expect(stageIn(1023, 900)).toBeNull();
    expect(stageIn(1440, 559)).toBeNull();
    expect(stageIn(1920, 900)).toMatchObject({ scale: 1, left: 240, top: 0 });
    expect(stageIn(1440, 1100)).toMatchObject({ scale: 1, left: 0, top: 100 });
  });
});

describe.each(OPEN)('the wide story with $name', ({ open }) => {
  const plan = widePlanOf(open);
  const route = wideRouteOf(plan);

  it('has the open steps one after the other, without a gap', () => {
    const gaps = route.stops.slice(1, -1).map((stop, index) => stop - (route.stops[index] ?? 0));
    for (const gap of gaps) {
      expect(gap).toBeGreaterThan(0.6);
      expect(gap).toBeLessThan(1.5);
    }
    expect(plan.places.includes(4)).toBe(open.dms || open.rooms);
    expect(plan.places.includes(5)).toBe(open.activity);
    expect(route.length).toBe(plan.starts.at(-1));
  });

  it.each(SCROLLS)('goes on after about the same small rest, with $by', ({ step, wait }) => {
    for (const { place, still, words, onward } of restsOf(plan, step, wait)) {
      const said = JSON.stringify({ place, still, words, onward });
      expect(still, said).toBeLessThanOrEqual(400);
      expect(onward, said).toBeLessThanOrEqual(1000);
      expect(words, said).toBeGreaterThanOrEqual(400);
      // Campaigns does nothing by itself, so it is the shortest.
      if (place === 3) expect(words, said).toBeLessThanOrEqual(520);
    }
  });

  it('comes to rest whole at every stop, from above and from below', () => {
    route.stops.forEach((stop, index) => {
      for (const from of [Math.max(0, stop - 1.2), Math.min(route.length, stop + 1.2)]) {
        const { story, frame } = lastOf(
          play(plan, 5, (time) => from + (stop - from) * Math.min(1, time * 2)),
        );
        expect(story.act, `stop ${String(stop)}`).toBe(index);
        const plates = shown(frame, PLATES);
        expect(plates).toHaveLength(index === 0 || index > plan.last ? 0 : 1);
        const words = plan.places.filter(
          (id) => (frame.parts[`words${String(id)}1`]?.o ?? 0) > 0.02,
        );
        const place = plan.places[index] ?? 0;
        expect(words).toEqual(place === 0 || place === 6 ? [] : [place]);
      }
    });
  });

  it.each([1, -1] as const)('never goes against the reader, %i', (way) => {
    const from = way > 0 ? 0 : route.length;
    const seen = play(plan, 14, (time) =>
      Math.min(route.length, Math.max(0, from + (way * route.length * time) / 9)),
    );
    seen.slice(1).forEach(({ story }, index) => {
      const before = seen[index]?.story;
      if (before === undefined) return;
      expect((story.act - before.act) * way).toBeGreaterThanOrEqual(0);
      expect((story.camera - before.camera) * way).toBeGreaterThanOrEqual(0);
    });
  });

  it.each(CASES)('sums to 0.00 against the reader: $push, then $pause s, $way', (reader) => {
    const { push, pause, way } = reader;
    const { seconds, where } = pushed(route.length, push, pause, way);
    let against = 0;
    const seen = play(plan, seconds, where);
    seen.slice(1).forEach(({ story }, index) => {
      const before = seen[index]?.story;
      if (before === undefined) return;
      against += Math.max(0, way * (before.act - story.act));
      against += Math.max(0, way * (before.camera - story.camera));
    });
    expect(against.toFixed(2)).toBe('0.00');
  });

  it('never shows the words of two steps, and draws no broken number', () => {
    const there = play(plan, 12, (time) => (route.length * time) / 12);
    const back = play(plan, 12, (time) => route.length * (1 - time / 12));
    for (const { frame, at } of [...there, ...back]) {
      const words = plan.places.filter((id) => (frame.parts[`words${String(id)}1`]?.o ?? 0) > 0.1);
      expect(words.length, `at ${String(at)}`).toBeLessThanOrEqual(1);
      for (const [id, part] of Object.entries(frame.parts)) {
        const isWhole = Object.values(part).every((value) => Number.isFinite(value));
        expect(isWhole, `${id} at ${String(at)}`).toBe(true);
      }
    }
  });

  it('shows nothing of what is closed', () => {
    const seen = play(plan, 12, (time) => (route.length * time) / 12);
    const closed = [
      ...(plan.places.includes(4) ? [] : ['roomPlate', 'chats']),
      ...(plan.places.includes(5) ? [] : ['news', 'moreNews', 'chosenNews']),
    ];
    for (const { frame } of seen) expect(shown(frame, closed)).toEqual([]);
  });
});

it('keeps the map quiet behind the small line, goes with it and is gone when it is', () => {
  const plan = widePlanOf(OPEN[0].open);
  const there = play(plan, 4, (time) => time / 4);
  const back = play(plan, 4, (time) => 1 - time / 4);
  for (const { frame, at } of [...there, ...back]) {
    const said = `at ${String(at)}`;
    const words = frame.parts['hero'];
    expect(frame.map.quiet.x, said).toBe(QUIET.x);
    expect(frame.map.quiet.y, said).toBeCloseTo(QUIET.y - at * HEIGHT + (words?.y ?? 0), 6);
    expect(frame.map.quietShare, said).toBeCloseTo(words?.o ?? 0, 2);
  }
  expect(lastOf(back).frame.map).toMatchObject({ quiet: QUIET, quietShare: 1 });
  expect(lastOf(there).frame.map.quietShare).toBe(0);
});

it('stands still when nothing changes, so its clock can stop', () => {
  const plan = widePlanOf(OPEN[0].open);
  const story = standWide(plan, 4.05, null);
  let moved = true;
  for (let tick = 0; tick < 5 * FPS; tick += 1) moved = goOnWide(plan, story, 4.05, 1 / FPS, STILL);
  expect(moved).toBe(false);
});
