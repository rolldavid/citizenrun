import { describe, expect, it } from 'vitest';

import { holdScroll } from '@/platform/stops/held';
import type { HeldScroll } from '@/platform/stops/held';

import { layOut, routeOf } from './layout';
import type { Route } from './layout';
import { goOn, standAt } from './story';
import { placesOf } from './use-stops';
import { widePlanOf, wideRouteOf } from './wide/plan';
import { goOnWide, standWide } from './wide/story';

const ALL = { dms: true, rooms: true, activity: true };
const FRAME = 1000 / 60;
const PLAN = widePlanOf(ALL);
const TALL = { width: 390, height: 844, words: [150, 150, 128, 172, 150], heroEnd: 440 };
const FORMS = [
  { name: 'a wide window', route: wideRouteOf(PLAN), height: 760 },
  { name: 'an upright window', route: routeOf(ALL), height: 844 },
  {
    name: 'a wide window with fewer steps',
    route: wideRouteOf(widePlanOf({ dms: false, rooms: false, activity: false })),
    height: 900,
  },
];

/** A trackpad's flick: a short push of the fingers, then a tail that falls off to nothing. */
function flick(peak: number, tail: number): number[] {
  const count = Math.round((tail * 1000) / FRAME);
  const fall = Array.from({ length: count }, (_, index) => peak ** (1 - index / count));
  return [...[0.15, 0.45, 0.8, 1, 0.97].map((share) => share * peak), ...fall].map((delta) =>
    Math.max(1, Math.round(delta)),
  );
}
const FLICKS = [
  { name: 'a weak flick', deltas: flick(24, 0.6) },
  { name: 'the flick of a hand', deltas: flick(55, 0.8) },
  { name: 'a strong flick', deltas: flick(120, 1) },
  { name: 'the strongest flick', deltas: flick(260, 1.2) },
];

/** The page of `route` in a window this high, at `from` windows of its scroll. */
function pageOf(route: Route, height: number, from: number) {
  const end = (): number => route.length * height + 50;
  const held: HeldScroll = holdScroll(placesOf(route, height), end, from * height);
  let time = 1000;
  let frame = time;
  const wait = (ms: number): void => {
    const until = time + ms;
    for (; frame <= until; frame += FRAME) held.frame(frame);
    time = until;
  };
  /** The page is busy: it draws no frame and hears no event for this long, and one frame then. */
  const block = (ms: number): void => {
    time += ms;
    frame = time;
    held.frame(frame);
    frame += FRAME;
  };
  return {
    held,
    where: (): number => held.at / height,
    wait,
    block,
    now: (): number => time,
    /** Sends events `gap` apart, with a frame after each; answers how far the page was after each. */
    send: (deltas: readonly number[], gap = FRAME): number[] =>
      deltas.map((delta) => {
        held.push(delta, time);
        wait(gap);
        return held.at / height;
      }),
    /** Waits until the page stands, and answers how long that was. */
    settle: (): number => {
      const from_ = time;
      while (held.isGoing) wait(FRAME);
      return time - from_;
    },
  };
}
const pairs = (route: Route): { from: number; to: number; way: 1 | -1 }[] =>
  route.stops.slice(1).flatMap((stop, index) => [
    { from: route.stops[index] ?? 0, to: stop, way: 1 as const },
    { from: stop, to: route.stops[index] ?? 0, way: -1 as const },
  ]);

describe.each(FORMS)('$name', ({ route, height }) => {
  it.each(FLICKS)('goes one step with $name and rests there whole', ({ deltas }) => {
    for (const { from, to, way } of pairs(route)) {
      const page = pageOf(route, height, from);
      const seen = page.send(deltas.map((delta) => delta * way));
      page.wait(1500);
      const said = `${String(from)} to ${String(to)}`;
      expect(page.where(), said).toBeCloseTo(to, 6);
      // It never goes past the step, and never back.
      seen.forEach((at, index) => {
        expect((to - at) * way, said).toBeGreaterThanOrEqual(-1e-9);
        expect((at - (seen[index - 1] ?? from)) * way, said).toBeGreaterThanOrEqual(0);
      });
    }
  });

  it('goes on with a second flick 150 ms after the first has come to rest', () => {
    for (const { deltas } of FLICKS) {
      route.stops.slice(2).forEach((stop, index) => {
        const page = pageOf(route, height, route.stops[index] ?? 0);
        page.send(deltas);
        page.settle();
        page.wait(150);
        page.send(deltas);
        page.settle();
        expect(page.where()).toBeCloseTo(stop, 6);
      });
    }
  });

  it('goes on with a second flick while the first still runs out', () => {
    const [first = [], strong = []] = [FLICKS[1]?.deltas, FLICKS[2]?.deltas];
    for (const after of [18, 30, 45]) {
      for (const second of [first, strong]) {
        const page = pageOf(route, height, 0);
        page.send(strong.slice(0, after));
        page.wait(60);
        page.send(second);
        page.settle();
        expect(page.where(), `after ${String(after)}`).toBeCloseTo(route.stops[2] ?? 0, 6);
      }
    }
  });

  it('turns round with a flick the other way, at once', () => {
    const page = pageOf(route, height, route.stops[1] ?? 0);
    page.send(flick(120, 1).slice(0, 20));
    page.send(flick(55, 0.8).map((delta) => -delta));
    page.settle();
    expect(page.where()).toBeCloseTo(route.stops[1] ?? 0, 6);
  });

  it.each([100, 53, 120])('goes on with every turn of a wheel, %i points long', (turn) => {
    for (const { from, to, way } of pairs(route)) {
      const page = pageOf(route, height, from);
      const [first = 0] = page.send([turn * way], 600);
      expect((first - from) * way).toBeGreaterThan(0);
      page.settle();
      expect(page.where()).toBeCloseTo(to, 6);
    }
  });

  it('goes on after three short turns of a wheel at most, and never back', () => {
    for (const { from, to, way } of pairs(route)) {
      const page = pageOf(route, height, from);
      const [first = 0, second = 0] = page.send([4 * way, 4 * way, 4 * way], 200);
      expect((first - from) * way).toBeGreaterThan(0);
      expect((second - first) * way).toBeGreaterThan(0);
      page.settle();
      expect(page.where()).toBeCloseTo(to, 6);
    }
  });

  it.each([150, 250, 400])('takes three turns %i ms apart to a step at most', (gap) => {
    const page = pageOf(route, height, 0);
    const turns = 3 * (route.stops.length - 1);
    page.send(new Array<number>(turns).fill(100), gap);
    page.settle();
    expect(page.where()).toBeGreaterThanOrEqual(route.length - 1e-6);
  });

  it('goes on from step to step with fingers that stay fast, and halts for none of them', () => {
    const page = pageOf(route, height, 0);
    page.send(new Array<number>(240).fill(30));
    expect(page.where()).toBeGreaterThanOrEqual((route.stops[3] ?? 0) - 0.05);
  });

  it('goes with slow fingers, point by point, and stays where they leave it', () => {
    const page = pageOf(route, height, 0);
    const slow = new Array<number>(200).fill(9);
    const seen = page.send(slow);
    seen.forEach((at, index) => {
      expect(at * height).toBeCloseTo(9 * (index + 1), 6);
    });
    page.wait(1000);
    expect(page.where() * height).toBeCloseTo(1800, 6);
  });

  it('comes to its step though slow fingers follow, and gives way when they go back', () => {
    const [first = 0, second = 0] = route.stops;
    const page = pageOf(route, height, first);
    page.send([100], 420);
    page.send(new Array<number>(4).fill(3));
    expect(page.held.isGoing).toBe(true);
    page.settle();
    expect(page.where()).toBeCloseTo(second, 6);
    const back = pageOf(route, height, first);
    back.send([100], 200);
    back.send([-3, -3]);
    expect(back.held.isGoing).toBe(false);
    expect(back.where()).toBeLessThan(second);
  });

  it('leads on from the step that stands where slow fingers left the page', () => {
    const [, first = 0, second = 0, third = 0] = route.stops;
    const page = pageOf(route, height, first);
    const shown = ((route.down[1] ?? 0) + 0.02 - first) * height;
    page.send(new Array<number>(Math.ceil(shown / 8)).fill(8));
    page.wait(600);
    expect(page.where()).toBeLessThan(second);
    page.send(flick(55, 0.8));
    page.settle();
    expect(page.where()).toBeCloseTo(third, 6);
  });

  it('takes the step from where a key, the scroll bar or a link has led', () => {
    const page = pageOf(route, height, 0);
    page.send(flick(55, 0.8).slice(0, 10));
    page.held.moved((route.stops[2] ?? 0) * height);
    expect(page.held.isGoing).toBe(false);
    page.wait(600);
    page.send(flick(55, 0.8));
    page.settle();
    expect(page.where()).toBeCloseTo(route.stops[3] ?? 0, 6);
  });

  it('is as good as there in half a second', () => {
    for (const { from, to } of pairs(route)) {
      const page = pageOf(route, height, from);
      page.send([100 * Math.sign(to - from)], 550);
      expect(Math.abs(page.where() - to) / Math.abs(to - from)).toBeLessThan(0.05);
    }
  });
});

describe('a browser that is busy', () => {
  const { route, height } = { route: wideRouteOf(PLAN), height: 760 };
  const sent = (deltas: readonly number[]): number => deltas.reduce((sum, delta) => sum + delta, 0);

  it('sends a flick in parts of 50 ms, and it is still one', () => {
    for (const { deltas } of FLICKS) {
      const page = pageOf(route, height, route.stops[2] ?? 0);
      for (let index = 0; index < deltas.length; index += 3) {
        page.send([sent(deltas.slice(index, index + 3))], 3 * FRAME);
      }
      page.settle();
      expect(page.where()).toBeCloseTo(route.stops[3] ?? 0, 1);
    }
  });

  it.each([
    [16, 60, 1, 1, 30, 8, 25, 1, 33, 1, 18],
    [16, 88, 1, 1, 26, 13, 10, 28, 17, 34, 13],
    [33, 1, 16, 8, 25, 33, 1, 17, 14],
  ])('sends the events of a flick unevenly, and it is still one', (...gaps) => {
    for (const { name, deltas } of FLICKS) {
      for (let first = 0; first < 25; first += 1) {
        const page = pageOf(route, height, route.stops[2] ?? 0);
        page.send(deltas.slice(0, first));
        // Each event brings what the flick has gone since the one before.
        const gone = (time: number): number => sent(deltas.slice(0, first + time / FRAME));
        let time = 0;
        for (let index = 0; first + time / FRAME < deltas.length; index += 1) {
          const gap = gaps[index % 40] ?? FRAME;
          page.wait(gap);
          page.send([gone(time + gap) - gone(time)], 0);
          time += gap;
        }
        page.settle();
        const said = `${name}, after ${String(first)}`;
        expect(Math.abs(page.where() - (route.stops[3] ?? 0)), said).toBeLessThan(0.05);
      }
    }
  });

  it.each([80, 160, 200])('halts for %i ms in a flick, and it is still one', (halt) => {
    const size = Math.round(halt / FRAME);
    for (const { name, deltas } of FLICKS) {
      for (let at = 5; at + size < deltas.length; at += 3) {
        const page = pageOf(route, height, route.stops[2] ?? 0);
        page.send(deltas.slice(0, at));
        page.wait((size - 1) * FRAME);
        page.send([sent(deltas.slice(at, at + size)), ...deltas.slice(at + size)]);
        page.settle();
        const said = `${name}, after ${String(at)}`;
        expect(Math.abs(page.where() - (route.stops[3] ?? 0)), said).toBeLessThan(0.05);
      }
    }
  });
});

describe('a page that is busy itself', () => {
  const FORM = FORMS.map(({ name, route, height }) => [name, route, height] as const);
  const sent = (deltas: readonly number[]): number => deltas.reduce((sum, delta) => sum + delta, 0);
  const said = (gaps: readonly number[]): string => gaps.map(String).join(' ');
  /** How long the page is away before it takes each of a flick's events, one after the other. */
  const AWAY = [
    [70],
    [90, 150, 110],
    [180],
    [250, 90],
    [55, 570, 416],
    [233, 18, 138, 98, 166, 120, 144],
    [420],
    [700],
  ];

  it.each(FORM)(
    'takes the events of a flick late and in heaps, and it is still one: %s',
    (...of) => {
      const [, route, height] = of;
      for (const { name, deltas } of FLICKS) {
        for (const gaps of AWAY) {
          for (const { from, to, way } of pairs(route)) {
            const page = pageOf(route, height, from);
            // The first event of a flick finds a page that still draws.
            page.send([(deltas[0] ?? 0) * way]);
            const gone = (time: number): number => sent(deltas.slice(1, 1 + time / FRAME));
            let time = 0;
            for (let index = 0; time / FRAME < deltas.length; index += 1) {
              const gap = gaps[index % gaps.length] ?? 0;
              page.block(gap);
              page.held.push((gone(time + gap) - gone(time)) * way, page.now());
              time += gap;
            }
            page.settle();
            page.wait(1500);
            const which = `${name}, ${said(gaps)}, ${String(from)} to ${String(to)}`;
            expect(Math.abs(page.where() - to), which).toBeLessThan(0.05);
          }
        }
      }
    },
  );

  it.each([60, 110, 200])('goes on with the next flick, with a frame every %i ms', (slow) => {
    const [, route, height] = FORM[0] ?? [];
    if (route === undefined || height === undefined) throw new Error('no form');
    for (const { name, deltas } of FLICKS) {
      const page = pageOf(route, height, 0);
      const per = Math.round(slow / FRAME);
      for (const step of [1, 2, 3]) {
        for (let at = 0; at < deltas.length; at += per) {
          page.held.push(sent(deltas.slice(at, at + per)), page.now());
          page.block(slow);
        }
        while (page.held.isAwake) page.block(slow);
        expect(page.where(), `${name}, step ${String(step)}`).toBeCloseTo(
          route.stops[step] ?? 0,
          6,
        );
      }
    }
  });

  it.each([60, 110, 200])(
    'goes on with every turn of a wheel, with a frame every %i ms',
    (slow) => {
      const [, route, height] = FORM[0] ?? [];
      if (route === undefined || height === undefined) throw new Error('no form');
      const page = pageOf(route, height, 0);
      for (const stop of route.stops.slice(1)) {
        page.held.push(100, page.now());
        while (page.held.isGoing) page.block(slow);
        for (let since = 0; since < 600; since += slow) page.block(slow);
        expect(page.where()).toBeCloseTo(stop, 6);
      }
    },
  );

  it('needs no more frames once the wheel has been quiet', () => {
    const page = pageOf(wideRouteOf(PLAN), 760, 0);
    expect(page.held.isAwake).toBe(false);
    page.held.push(3, page.now());
    expect(page.held.isAwake).toBe(true);
    page.wait(300);
    expect(page.held.isAwake).toBe(true);
    page.wait(200);
    expect(page.held.isAwake).toBe(false);
  });
});

describe('the step that stands', () => {
  const STEP = 0.004;
  /** Where the story takes each step as reached when the page is moved slowly through all of it. */
  function reached(route: Route, way: 1 | -1, placeAt: (at: number) => number): number[] {
    const found: number[] = [];
    let before = way > 0 ? 0 : route.places.length - 1;
    for (let gone = 0; gone <= route.length; gone += STEP) {
      const at = way > 0 ? gone : route.length - gone;
      const now = placeAt(at);
      if ((now - before) * way > 0) found.push(at);
      before = now;
    }
    return way > 0 ? found : found.reverse();
  }
  const near = (found: readonly number[], said: readonly number[]): void => {
    expect(found).toHaveLength(said.length);
    found.forEach((at, index) => {
      expect(Math.abs(at - (said[index] ?? 0)), `step ${String(index + 1)}`).toBeLessThan(0.02);
    });
  };

  it.each([1, -1] as const)('is the one the wide story shows, %i', (way) => {
    const route = wideRouteOf(PLAN);
    const story = standWide(PLAN, way > 0 ? 0 : route.length, null);
    const found = reached(route, way, (at) => {
      const before = story.act;
      // Long enough for the act to come to its end.
      for (let tick = 0; tick < 6; tick += 1) goOnWide(PLAN, story, at, 0.05, { x: 0, y: 0 });
      return way > 0 ? Math.ceil(Math.max(before, story.act)) : Math.floor(story.act);
    });
    near(found, way > 0 ? route.down : route.up);
  });

  it.each([1, -1] as const)('is the one the upright story shows, %i', (way) => {
    const route = routeOf(ALL);
    const plan = layOut(route, { ...TALL, insets: { top: 0, bottom: 0 } })?.plan;
    if (plan === undefined) throw new Error('no room');
    let story = standAt(plan, way > 0 ? 0 : route.length, null);
    const found = reached(route, way, (at) => {
      story = goOn(story, plan, at, 0.5).story;
      return route.places.indexOf(story.want);
    });
    near(found, way > 0 ? route.down : route.up);
  });
});
