import { describe, expect, it } from 'vitest';

import { typeRoles } from '@citizenrun/shared';

import { drawnAt, layOut, routeOf } from './layout';
import type { Route } from './layout';
import { frameOf, goOn, standAt } from './story';
import type { Frame, Plan, Story } from './story';

const ALL = { dms: true, rooms: true, activity: true };
const FPS = 60;
const NO_INSETS = { top: 0, bottom: 0 };
/** Windows a phone and a tablet have, with the height of the words measured in the design. */
const WINDOWS = [
  {
    name: 'a small phone',
    width: 360,
    height: 740,
    words: [150, 172, 150, 172, 172],
    heroEnd: 470,
  },
  {
    name: 'a phone under its bars',
    width: 390,
    height: 664,
    words: [150, 150, 128, 172, 150],
    heroEnd: 440,
  },
  { name: 'a phone', width: 390, height: 844, words: [150, 150, 128, 172, 150], heroEnd: 440 },
  {
    name: 'a large phone',
    width: 430,
    height: 932,
    words: [128, 150, 128, 150, 150],
    heroEnd: 440,
  },
  { name: 'a tablet', width: 820, height: 1180, words: [150, 204, 150, 176, 204], heroEnd: 620 },
] as const;

function planOf(window: (typeof WINDOWS)[number], route: Route): Plan {
  const laid = layOut(route, { ...window, insets: NO_INSETS });
  if (laid === null) throw new Error(`${window.name} has no room`);
  return laid.plan;
}

type Seen = { at: number; frame: Frame; story: Story };

/** Plays a scroll: `where` answers the scroll at a second. */
function play(plan: Plan, seconds: number, where: (time: number) => number): Seen[] {
  let story = standAt(plan, where(0), null);
  const seen: Seen[] = [
    { at: where(0), frame: frameOf(story, plan), story: structuredClone(story) },
  ];
  for (let tick = 1; tick <= seconds * FPS; tick += 1) {
    const scroll = where(tick / FPS);
    story = goOn(story, plan, scroll, 1 / FPS).story;
    seen.push({ at: scroll, frame: frameOf(story, plan), story: structuredClone(story) });
  }
  return seen;
}

/** The objects a reader sees: what a part shows is its own opacity. */
function objectsIn(frame: Frame): number[] {
  return frame.contents.flatMap((part, id) => (part.o > 0.02 ? [id] : []));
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

describe.each(WINDOWS)('the story in $name', (window) => {
  const route = routeOf(ALL);
  const plan = planOf(window, route);
  const end = route.length;

  it('stands whole at every stop, one place at a time', () => {
    route.stops.forEach((stop, index) => {
      const place = route.places[index];
      const { frame } = play(plan, 0.1, () => stop)[0] ?? {};
      const shows = place === 0 || place === 7 ? [] : [place];
      expect(objectsIn(frame as Frame), `stop ${String(stop)}`).toEqual(shows);
    });
  });

  it.each([
    { by: 'the turns of a wheel', step: 120, ticks: 20 },
    { by: 'one long push', step: 6, ticks: 1 },
  ])('leaves each place after about the same small rest, with $by', ({ step, ticks }) => {
    const { height } = window;
    const seconds = ((end * height) / step) * (ticks / FPS);
    const seen = play(
      plan,
      seconds,
      (time) => (Math.floor((time * FPS) / ticks + 1e-6) * step) / height,
    );
    route.places.slice(1, -1).forEach((place) => {
      const stood = seen.filter(
        ({ story }) => story.place === place && story.contents[place] === 1,
      );
      const still = (stood.at(-1)?.at ?? 0) - (stood[0]?.at ?? 0);
      expect(still, `place ${String(place)}`).toBeGreaterThan(0.2);
      expect(still, `place ${String(place)}`).toBeLessThanOrEqual(0.61 + step / height);
    });
  });

  it.each([
    ['down', 0, end],
    ['up', end, 0],
  ])('never shows the contents of two places over each other on the way %s', (_, from, to) => {
    for (const seconds of [3, 9, 20]) {
      const seen = play(plan, seconds, (time) => from + ((to - from) * time) / seconds);
      for (const { frame } of seen) {
        const shown = objectsIn(frame);
        // The person's page comes over the office's whole, as a page of the app does.
        const isSlide = shown.length === 2 && shown[0] === 2 && shown[1] === 3 && frame.sliding;
        expect(shown.length <= 1 || isSlide, JSON.stringify(shown)).toBe(true);
        const said = frame.words.filter((words) => words.o > 0.02);
        expect(said.length).toBeLessThanOrEqual(1);
      }
    }
  });

  it.each([
    ['down', 1],
    ['up', -1],
  ])('moves nothing against the reader on the way %s', (_, sign) => {
    const seconds = 12;
    const seen = play(plan, seconds, (time) => {
      const share = time / seconds;
      return sign === 1 ? share * end : (1 - share) * end;
    });
    let against = 0;
    for (let index = 1; index < seen.length; index += 1) {
      const a = seen[index - 1]?.frame as Frame;
      const b = seen[index]?.frame as Frame;
      // The hero's ground and the words of a step go up as the reader goes down, and the other way.
      against = Math.max(against, sign * (a.up - b.up));
      for (let step = 1; step < 6; step += 1) {
        const before = a.words[step];
        const after = b.words[step];
        if (before === undefined || after === undefined || before.o < 0.02 || after.o < 0.02)
          continue;
        against = Math.max(against, sign * (after.y - before.y));
      }
    }
    expect(against).toBeLessThan(0.01);
  });

  it.each(CASES)('sums to 0.00 against the reader: $push, then $pause s, $way', (reader) => {
    const { push, pause, way } = reader;
    const { seconds, where } = pushed(end, push, pause, way);
    let against = 0;
    const seen = play(plan, seconds, where);
    seen.slice(1).forEach(({ story }, index) => {
      const before = seen[index]?.story;
      if (before === undefined) return;
      const place = (id: number): number => route.places.findIndex((known) => known === id);
      against += Math.max(0, way * (before.camera - story.camera));
      against += Math.max(0, way * (place(before.place) - place(story.place)));
    });
    expect(against.toFixed(2)).toBe('0.00');
  });

  it('is whole 0.4 seconds after the scroll stops, wherever it stops', () => {
    for (let stop = 0.05; stop < end; stop += 0.09) {
      for (const from of [Math.max(0, stop - 1.2), Math.min(end, stop + 1.2)]) {
        const run = 0.5;
        const seen = play(plan, run + 0.9, (time) =>
          time >= run ? stop : from + ((stop - from) * time) / run,
        );
        const whole = seen[Math.round((run + 0.4) * FPS)]?.story as Story;
        const last = seen[seen.length - 1]?.story as Story;
        expect(whole.place, `at ${stop.toFixed(2)}`).toBe(last.place);
        expect(whole.contents.map((o) => Math.round(o * 20) / 20)).toEqual(
          last.contents.map((o) => Math.round(o * 20) / 20),
        );
        const shown = last.contents.filter((o) => o === 1).length;
        expect(shown).toBe(last.place === 0 || last.place === 7 ? 0 : 1);
      }
    }
  });

  it('keeps every place inside the window and under its words', () => {
    for (const id of route.places.filter((place) => place !== 0 && place !== 7)) {
      const place = plan.places[id];
      if (place === undefined) throw new Error('no place');
      expect(place.x).toBeGreaterThanOrEqual(0);
      expect(place.x + place.w).toBeLessThanOrEqual(window.width);
      expect(place.y + place.h).toBeLessThanOrEqual(window.height - 40);
      expect(place.y).toBeGreaterThan(plan.wordsTop);
    }
  });
});

describe('the route', () => {
  it('closes without a gap over what is not open', () => {
    const whole = routeOf(ALL);
    expect(whole.places).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(whole.length).toBeCloseTo(4.87);
    const quiet = routeOf({ ...ALL, activity: false });
    expect(quiet.places).toEqual([0, 1, 2, 3, 4, 5, 7]);
    const bare = routeOf({ dms: false, rooms: false, activity: false });
    expect(bare.places).toEqual([0, 1, 2, 3, 4, 7]);
    for (const route of [whole, quiet, bare]) {
      expect(route.edges).toHaveLength(route.places.length - 1);
      const marks = route.stops.flatMap((stop, index) => [stop, route.edges[index] ?? Infinity]);
      expect(marks).toEqual([...marks].sort((a, b) => a - b));
    }
  });

  it('gives a window that is too low the still page', () => {
    expect(
      layOut(routeOf(ALL), {
        width: 740,
        height: 360,
        words: [150, 150, 150, 150, 150],
        heroEnd: 400,
        insets: NO_INSETS,
      }),
    ).toBeNull();
  });

  it('gives larger text the still page, whose panels grow with their words', () => {
    const { words, ...window } = WINDOWS[4];
    const laid = (grown: number): unknown =>
      layOut(routeOf(ALL), { ...window, words, insets: NO_INSETS, grown });
    expect(laid(1)).toEqual(layOut(routeOf(ALL), { ...window, words, insets: NO_INSETS }));
    expect(laid(1.1)).not.toBeNull();
    expect(laid(1.15)).toBeNull();
    expect(laid(1.3)).toBeNull();
  });

  it('keeps the name on its line in larger text, and changes nothing in text of the usual size', () => {
    const room = { page: 560, room: 420 };
    const usual = drawnAt(350, room, true).places;
    expect(drawnAt(350, room, true, 1).places).toEqual(usual);
    for (const grown of [1.15, 1.35, 2, 3]) {
      const { places } = drawnAt(350, room, true, grown);
      for (const [index, place] of places.entries()) {
        const { size } = typeRoles.heading;
        // The name is as wide as eleven and a third times the size of its letters.
        const end = place.name.x + (place.name.s * size * grown) / 0.0885;
        const edge = index === 2 ? place.art.x - place.art.s / 2 : place.w;
        expect(end).toBeLessThanOrEqual(edge);
        expect(place.name.s).toBeLessThanOrEqual(usual[index]?.name.s ?? 0);
      }
    }
  });

  it('stands at once where a leap leads', () => {
    const route = routeOf(ALL);
    const plan = planOf(WINDOWS[2], route);
    const { story } = goOn(standAt(plan, 0, null), plan, route.length, 1 / FPS);
    expect(story.place).toBe(7);
    expect(frameOf(story, plan).up).toBeCloseTo(plan.height);
  });
});
