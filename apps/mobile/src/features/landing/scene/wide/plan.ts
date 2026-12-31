// The wide window's story, worked out once for what is open: where each step stands in the scroll, and
// the way of the camera (D-1184, D-1187). Lengths of the scroll are in windows.
import type { LandingOpen } from '@citizenrun/shared';
import { landingSteps } from '@citizenrun/shared';

import type { Route } from '../layout';

/** 0 the hero, 1 Explore, 2 the offices, 3 Campaigns, 4 Chats, 5 Activity, 6 the end. */
export type WidePlace = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** The camera: where home stands on the stage, how near it is, how steep, and what is lit. */
export type Camera = {
  x: number;
  y: number;
  zoom: number;
  tilt: number;
  turn: number;
  light: number;
  lines: number;
  rise: number;
  dim: number;
  near: number;
  veil: number;
  at: number;
  soft: number;
  fog: number;
};
type Mark = readonly [at: number, to: number];

export type WidePlan = {
  /** The places in their order, from the hero to the end. */
  places: readonly WidePlace[];
  /** The number of the last step in `places`. */
  last: number;
  /** Where each place begins in the scroll. */
  starts: readonly number[];
  /** Where the end stands. */
  end: number;
  /** The place in the story that each place in the scroll leads to. */
  marks: readonly Mark[];
  cameras: readonly { at: number; view: Camera }[];
};

/**
 * How long each step stands in the scroll: the longer, the more it does by itself, so each goes on
 * after about the same small rest (story.test.ts).
 */
const LENGTH: Readonly<Record<WidePlace, number>> = {
  0: 1,
  1: 1.3,
  2: 0.9,
  3: 0.7,
  4: 1.05,
  5: 0.93,
  6: 0,
};
/** The way to the end: its ground comes up with the scroll. */
const TO_END = 0.52;
/** The way into a step begins this much before it, and has ended this much after. */
const LEAD = 0.6;
const PAST = 0.1;
/** The share of a way after which the reader has set out on it. */
export const BEGUN = 0.12;

const FAR: Camera = {
  x: 985,
  y: 492,
  zoom: 0.312,
  tilt: 0.98,
  turn: -0.05,
  light: 1,
  lines: 0.2,
  rise: 0,
  dim: 1,
  near: 0,
  veil: 1,
  at: 0.36,
  soft: 1,
  fog: 0,
};
const NEAR: Camera = {
  ...FAR,
  y: 655,
  zoom: 4.8,
  tilt: 0.86,
  turn: 0,
  lines: 0.03,
  rise: 1,
  dim: 0.5,
  near: 1,
  at: 0.44,
  soft: 0,
};
const NEWS: Camera = {
  ...NEAR,
  x: 720,
  y: 650,
  zoom: 3.9,
  tilt: 1,
  light: 0.95,
  dim: 0.6,
  veil: 0,
  fog: 1,
};
const END: Camera = {
  ...FAR,
  x: 1035,
  y: 560,
  zoom: 0.322,
  tilt: 1.02,
  turn: -0.04,
  lines: 0.22,
  veil: 0,
  soft: 0,
};

/** The camera on its way into each place, by the share of the way. */
const INTO: Readonly<Record<WidePlace, readonly { share: number; view: Camera }[]>> = {
  0: [{ share: 1, view: FAR }],
  1: [
    {
      share: 0.4,
      view: {
        ...FAR,
        x: 1150,
        y: 480,
        zoom: 0.219,
        tilt: 0.86,
        turn: 0,
        lines: 0.34,
        at: 0.44,
        soft: 0,
      },
    },
    {
      share: 0.56,
      view: {
        ...FAR,
        x: 1150,
        y: 500,
        zoom: 0.221,
        tilt: 0.9,
        turn: 0.02,
        lines: 0.34,
        at: 0.44,
        soft: 0,
      },
    },
    {
      share: 0.68,
      view: {
        ...FAR,
        x: 1145,
        y: 530,
        zoom: 0.23,
        tilt: 1,
        turn: 0.05,
        lines: 0.26,
        rise: 1,
        dim: 0.2,
        at: 0.44,
        soft: 0,
      },
    },
    { share: 0.93, view: { ...NEAR, zoom: 4.6, turn: 0.02, lines: 0.04 } },
    { share: 1, view: NEAR },
  ],
  2: [
    { share: 1, view: { ...NEAR, x: 930, y: 700, zoom: 6.4, tilt: 0.98, turn: -0.1, light: 0.6 } },
  ],
  3: [
    {
      share: 1,
      view: {
        ...NEAR,
        x: 420,
        y: 730,
        zoom: 5.4,
        tilt: 1.02,
        turn: 0.1,
        light: 0.6,
        veil: -1,
        at: 0.5,
      },
    },
  ],
  4: [
    {
      share: 1,
      view: { ...NEAR, x: 1010, y: 740, zoom: 6.2, tilt: 1.02, turn: -0.08, light: 0.6 },
    },
  ],
  5: [
    { share: 0.7, view: { ...NEWS, zoom: 4.1 } },
    { share: 1, view: NEWS },
  ],
  6: [
    { share: 0.75, view: { ...END, x: 1010, zoom: 0.3, lines: 0.24 } },
    { share: 1, view: END },
  ],
};

export function widePlanOf(open: LandingOpen): WidePlan {
  const steps = landingSteps(open);
  const places: WidePlace[] = [0, 1, 2, 3];
  if (steps.includes('chats')) places.push(4);
  if (steps.includes('activity')) places.push(5);
  places.push(6);
  const last = places.length - 2;
  const starts = [0];
  let start = 0;
  places.slice(0, -1).forEach((place, index) => {
    start += LENGTH[place] + (index === last ? TO_END : 0);
    starts.push(start);
  });
  const end = start;
  const marks: Mark[] = [
    [0, 0],
    [0.95, 0.5],
    [1.35, 1],
  ];
  starts.slice(2, -1).forEach((at, index) => {
    marks.push([at - LEAD, index + 1], [at + PAST, index + 2]);
  });
  marks.push([end - 0.98, last], [end - 0.06, last + 1]);
  const cameras = places.flatMap((place, index) =>
    INTO[place].map(({ share, view }) => ({ at: Math.max(0, index - 1 + share), view })),
  );
  return { places, last, starts, end, marks, cameras };
}

/** Where the story takes each place after the first as reached, from above and from below (story.test.ts). */
function reachedAt({ starts, last, end }: WidePlan): Pick<Route, 'down' | 'up'> {
  const into = starts.slice(2, last + 1).map((start) => start - LEAD);
  const way = LEAD + PAST;
  return {
    down: [0.974, ...into.map((from) => from + way * BEGUN), end - 1.06],
    up: [1.326, ...into.map((from) => from + way * (1 - BEGUN)), end - 1],
  };
}

/** The same places as the upright scene names them, so a window that changes its form keeps the step. */
export function wideRouteOf(plan: WidePlan): Route {
  const names = { 0: 0, 1: 1, 2: 2, 3: 4, 4: 5, 5: 6, 6: 7 } as const;
  return {
    places: plan.places.map((place) => names[place]),
    stops: plan.starts.map((start, index) =>
      index === 0 ? 0 : index === 1 ? 1.35 : index > plan.last ? plan.end : start + 0.05,
    ),
    edges: plan.starts.slice(1).map((start) => start - 0.3),
    ...reachedAt(plan),
    length: plan.end,
  };
}
