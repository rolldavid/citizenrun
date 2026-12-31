import { landingScene, landingWide } from '@citizenrun/shared/landing';
// Where everything of the upright scene stands in a window: pure, and worked out once for each window.
import { landingSteps, size, textScale, typeRoles } from '@citizenrun/shared';
import type { LandingOpen, LandingStepId } from '@citizenrun/shared';

import { stageIn } from '../components/stage';
import type { Stage } from '../components/stage';

import { quietOn } from './quiet';
import type { Line, Quiet } from './quiet';
import { clamp, HOLD } from './story';
import type { Box, Place, PlaceId, Plan, Pose, View } from './story';

const { card, page, room, row, object: WIDEST, side: SIDE } = landingScene;
const SMALL_WINDOW = 600;
const LOW_WINDOW = 700;

/**
 * Where each place stands in the scroll, and past where the next one begins, in windows. The object
 * takes the same time into every place, so each has about the same length (story.test.ts).
 */
const SEGMENTS: readonly { place: PlaceId; at: number; until: number }[] = [
  { place: 0, at: 0, until: 0.8 },
  { place: 1, at: 0.98, until: 1.38 },
  { place: 2, at: 1.68, until: 1.96 },
  { place: 3, at: 2.26, until: 2.54 },
  { place: 4, at: 2.85, until: 3.13 },
  { place: 5, at: 3.45, until: 3.73 },
  { place: 6, at: 4.05, until: 4.43 },
];
const END_AFTER = 0.44;

export type Route = {
  places: readonly PlaceId[];
  /** Where each stands in the scroll, in windows: a place to go to when the window changes. */
  stops: readonly number[];
  edges: readonly number[];
  /** From where each place after the first is the one that stands, on the way down and on the way up. */
  down: readonly number[];
  up: readonly number[];
  /** How long the scroll is before the end stands, in windows. */
  length: number;
};

/** The places of the story while `open` is what may be shown; what is closed leaves no gap. */
export function routeOf(open: LandingOpen): Route {
  const steps = landingSteps(open);
  const places: PlaceId[] = [];
  const stops: number[] = [];
  const edges: number[] = [];
  let start = 0;
  let cut = 0;
  for (const segment of SEGMENTS) {
    const isShown =
      (segment.place !== 5 || steps.includes('chats')) &&
      (segment.place !== 6 || steps.includes('activity'));
    if (isShown) {
      places.push(segment.place);
      stops.push(segment.at - cut);
      edges.push(segment.until - cut);
    } else {
      cut += segment.until - start;
    }
    start = segment.until;
  }
  const length = start - cut + END_AFTER;
  places.push(7);
  stops.push(length);
  const down = edges.map((edge) => edge + HOLD);
  const up = edges.map((edge) => edge - HOLD);
  return { places, stops, edges, down, up, length };
}

export type Shape = {
  /** What a low window leaves out of the office's page, of the person's and of the discussion, and a narrow one of the discussion's head. */
  hides: {
    facts: boolean;
    section: boolean;
    second: boolean;
    lastLink: boolean;
    rule: boolean;
    more: boolean;
  };
  /** The height of the hero of the two pages, and of a line of the person's links. */
  band: number;
  link: number;
  /** A row's buttons stand under its words. */
  stacked: boolean;
  /** Each panel is as high as its words make it, in larger text; the moving scene's have fixed heights. */
  whole: boolean;
};

/** The size the name is drawn at, which every place scales. */
const NAME_SIZE = typeRoles.heading.size;
/** The size at which the name fills a line one point long. */
const NAME_SHARE = 0.0885;
/** From here the discussion's head holds the name and the menu's dots beside each other. */
const MORE_FROM = 314;
function sized(px: number): number {
  return px / NAME_SIZE;
}
/** The scale `s`, or the one with which the name still fits `room` points in text `grown` times as large. */
function fitting(s: number, room: number, grown: number): number {
  return grown > 1 ? Math.min(s, sized((room * NAME_SHARE) / grown)) : s;
}
function pose(x: number, y: number, s: number): Pose {
  return { x, y, s };
}

/** Every picture by place, each at 0, for a picture `width` wide with this much height for the two tall ones. */
export function drawnAt(
  width: number,
  space: { page: number; room: number },
  stacked: boolean,
  /** How many times as large the reader's text is. */
  grown = 1,
): { places: Place[]; shape: Shape } {
  // The office's page, and the person's over it, leave out what there is no room for.
  const most = Math.min(space.page, page.most);
  const base =
    [page.whole, page.noFacts, page.noSection].find((height) => most >= height) ?? page.least;
  const pageHeight = Math.min(most, base + page.more);
  const band = page.band + pageHeight - base;
  const links = pageHeight - (band - page.over) - page.actions - row.gap;
  const hasLastLink = links >= 4 * size.target + row.gap;
  const pageName = Math.min(22, (width - 114) * NAME_SHARE);
  const chatName = Math.min(15, (width - 112) * NAME_SHARE);
  const pageBox = { x: 0, y: 0, w: width, h: pageHeight };
  const pageArt = pose(width - 16 - page.plate / 2, band - 120 + page.plate / 2, page.art);

  const cardWidth = Math.min(width, stacked ? card.compact : card.medium);
  const cardName = Math.min(18, width * 0.0503);
  const lines = row.eyebrow + row.name + row.line;
  const rowHeight = 2 * row.padding + lines + (stacked ? row.gap + row.button : 0);
  const rowWords = row.padding + row.tile + row.gap;
  const rowName = fitting(sized(16), width - rowWords - row.padding, grown);
  const noticeHeight = 2 * row.padding + 2 * row.name + row.line;
  const roomHeight = Math.min(space.room, room.height);

  const cardPlace: Place = {
    x: 0,
    y: 0,
    w: cardWidth,
    h: card.art + card.gap + card.name + card.line + 8 + card.pay + card.below,
    name: pose(
      16,
      card.art + card.gap + card.name / 2,
      fitting(sized(cardName), cardWidth - 32, grown),
    ),
    art: pose(cardWidth / 2, card.art - 4 - card.artSide / 2, card.artSide),
  };
  const office: Place = {
    ...pageBox,
    name: pose(20, band - 89, fitting(sized(pageName), width - 114, grown)),
    art: pageArt,
  };
  const person: Place = {
    ...pageBox,
    name: pose(page.nameLeft, band - 73, fitting(sized(15), width - page.nameLeft - 16, grown)),
    art: pageArt,
  };
  const inCampaigns: Place = {
    x: 0,
    y: 0,
    w: width,
    h: rowHeight,
    name: pose(rowWords, row.padding + row.eyebrow + row.name / 2, rowName),
    art: pose(row.padding + row.tile / 2, row.padding + lines / 2, row.tile),
  };
  const discussion: Place = {
    x: 0,
    y: 0,
    w: width,
    h: roomHeight,
    name: pose(96, 25, fitting(sized(chatName), width - 112, grown)),
    art: pose(66, room.head / 2, room.tile),
  };
  const notice: Place = {
    x: 0,
    y: 0,
    w: width,
    h: noticeHeight,
    name: pose(rowWords, row.padding + row.name * 1.5, rowName),
    art: pose(row.padding + row.tile / 2, noticeHeight / 2, row.tile),
  };
  return {
    places: [cardPlace, cardPlace, office, person, inCampaigns, discussion, notice, notice],
    shape: {
      hides: {
        facts: base < page.whole,
        section: base < page.noFacts,
        second: base < page.noSection,
        lastLink: !hasLastLink,
        rule: roomHeight < room.withRule,
        more: width < MORE_FROM,
      },
      band,
      link: Math.min(64, links / (hasLastLink ? 4 : 3)),
      stacked,
      whole: false,
    },
  };
}

export type Measured = {
  width: number;
  height: number;
  /** The height of the words of each step, from the first; those of a step that is not shown are 0. */
  words: readonly number[];
  /** Where the hero's words and its ZIP field end. */
  heroEnd: number;
  /** What the system keeps at the top and at the bottom of the window. */
  insets: { top: number; bottom: number };
  /** How many times as large the reader's text is; 1 where it is not told. */
  grown?: number;
};

/** The least a place needs under its words; a window with less gets the still page. */
const LEAST = { page: page.least, room: 300, card: 200, row: 150, notice: 100 } as const;
const BOTTOM = 44;
/** The hero's words leave at least this much of the first window to the map. */
const LEAST_BELOW = 60;

export const ASPECT = 1.25;
/** Home in the country's drawing, in kilometres from its middle (map.tsx draws it round home). */
export const COUNTRY = {
  width: 4720,
  height: 3020,
  homeX: 940,
  homeY: 1935,
  middleY: 1730,
  foot: 220,
} as const;

function cameraOf(
  route: Route,
  places: readonly Place[],
  at: { width: number; height: number; first: View },
): View[] {
  const { width, height, first } = at;
  const near = width < SMALL_WINDOW ? 1 : 1.3;
  const middle = width / 2;
  const stop = (place: PlaceId): number => route.stops[route.places.indexOf(place)] ?? 0;
  const under = (place: PlaceId, more: number): number => {
    const { y, h } = places[place] ?? { y: 0, h: 0 };
    return (y + h + more + height) / 2 + 6;
  };
  const view = (when: number, y: number, zoom: number, tilt: number): View => ({
    at: when,
    x: middle,
    y,
    zoom: zoom * near,
    tilt,
  });
  const onPin = places[1] ?? { y: 0, h: 0 };
  const inRow = places[4] ?? { y: 0, h: 0 };
  const pin = onPin.y + onPin.h + 68;
  const rowUnder = under(4, inRow.h * 0.8 + 10);
  const views = [
    first,
    { ...first, at: 0.1 },
    view(stop(1) - 0.05, pin, 3.2, 38),
    view(1.2, pin, 3.2, 38),
    view(stop(2), height * 0.62, 2.7, 30),
    view(stop(3), height * 0.66, 2.5, 30),
    view(stop(4) - 0.08, rowUnder, 4.1, 44),
    view(stop(4) + 0.2, rowUnder, 4.1, 44),
  ];
  if (route.places.includes(5)) views.push(view(stop(5), height * 0.6, 2.8, 30));
  if (route.places.includes(6)) {
    const noticeUnder = under(6, 0);
    views.push(
      view(stop(6) - 0.08, noticeUnder, 3.3, 48),
      view(stop(6) + 0.2, noticeUnder, 3.3, 48),
    );
  }
  const last = views[views.length - 1] ?? first;
  const edge = route.length - END_AFTER;
  views.push(
    { ...last, at: Math.max(last.at + 0.01, edge - 0.2), y: last.y - 16 },
    view(edge + 0.18, height * 0.2, 3.2, 44),
    view(route.length, height * 0.04, 3.2, 44),
  );
  return views;
}

/** `quiet` is in kilometres on the map: only on a wide window does the line stand before the country. */
type Hero = { tile: Box | null; first: View; quiet: Quiet | null };

/** On a wide window the country and the office stand beside the words. */
function wideHeroOf(stage: Stage, line: Line | null): Hero {
  const { width, height, scale, left, top } = stage;
  const { office } = landingWide;
  const zoom = Math.min((0.62 * width) / COUNTRY.width, (0.9 * height) / COUNTRY.height);
  const x = width * 0.68 + (COUNTRY.homeX + 40) * zoom;
  const y = (height + landingWide.header) / 2 + (COUNTRY.middleY - COUNTRY.homeY) * zoom;
  const quiet = line === null ? null : quietOn(stage, line);
  return {
    tile: {
      x: left + office.x * scale,
      y: top + office.y * scale,
      w: office.width * scale,
      h: office.width * ASPECT * scale,
    },
    first: { at: 0, x, y, zoom, tilt: 0 },
    quiet: quiet && {
      x: COUNTRY.homeX + (quiet.x - x) / zoom,
      y: COUNTRY.homeY - (quiet.y - y) / zoom,
      halfWidth: quiet.halfWidth / zoom,
      halfHeight: quiet.halfHeight / zoom,
      easeX: quiet.easeX / zoom,
      easeY: quiet.easeY / zoom,
    },
  };
}

/** The hero's picture: the country under the ZIP field, and the office's card on it where it is whole. */
export function heroOf(
  measured: Pick<Measured, 'width' | 'height' | 'heroEnd'>,
  line: Line | null = null,
): Hero {
  const { width, height, heroEnd } = measured;
  const stage = stageIn(width, height);
  if (stage !== null) return wideHeroOf(stage, line);
  const below = Math.max(0, height - heroEnd);
  const { tile } = landingScene;
  const tileWidth = Math.min(
    width < SMALL_WINDOW ? tile.compact : tile.medium,
    (below - 40) / ASPECT,
  );
  const hasTile = tileWidth >= 150;
  const tileHeight = tileWidth * ASPECT;
  const zoom = Math.min(
    (1.16 * width) / COUNTRY.width,
    Math.max(100, below - 20) / COUNTRY.height + (hasTile ? 1 : 0),
    0.17,
  );
  return {
    tile: hasTile
      ? {
          x: (width - tileWidth) / 2,
          y: heroEnd + (below - tileHeight) / 2,
          w: tileWidth,
          h: tileHeight,
        }
      : null,
    first: {
      at: 0,
      x: width / 2 + (COUNTRY.homeX + 40) * zoom,
      y: heroEnd + below / 2 + (hasTile ? 10 : 0) + (COUNTRY.middleY - COUNTRY.homeY) * zoom,
      zoom,
      tilt: 0,
    },
    quiet: null,
  };
}

/** The scene in a window; null where the window is too low for it, or the text too large for its panels. */
export function layOut(route: Route, measured: Measured): { plan: Plan; shape: Shape } | null {
  const { width, height, words, heroEnd, insets, grown = 1 } = measured;
  if (grown >= textScale.tightFrom) return null;
  const small = width < SMALL_WINDOW;
  const objectWidth = Math.min(width - 2 * (small ? SIDE.compact : SIDE.medium), WIDEST);
  const left = (width - objectWidth) / 2;
  const wordsTop =
    insets.top + (height < SMALL_WINDOW ? 16 : height < LOW_WINDOW ? 22 : small ? 32 : 56);
  const under = height < LOW_WINDOW ? 16 : small ? 22 : 34;
  const top = (step: number): number => wordsTop + (words[step - 1] ?? 0) + under;
  const free = (step: number): number => height - insets.bottom - BOTTOM - top(step);
  const isLow =
    heroEnd > height - LEAST_BELOW ||
    free(1) < LEAST.card ||
    free(2) < LEAST.page ||
    free(3) < LEAST.row ||
    (route.places.includes(5) && free(4) < LEAST.room) ||
    (route.places.includes(6) && free(5) < LEAST.notice);
  if (isLow) return null;

  const drawn = drawnAt(
    objectWidth,
    { page: free(2), room: Math.max(LEAST.room, free(4)) },
    small,
    grown,
  );
  const step = [1, 1, 2, 2, 3, 4, 5, 5] as const;
  const places = drawn.places.map((place, id): Place => {
    const at = step[id] ?? 1;
    const spare = free(at) - place.h;
    const more =
      at === 1
        ? Math.max(0, (spare - 130) * 0.4)
        : at === 2 || at === 4
          ? Math.min(20, spare / 2)
          : 0;
    return { ...place, x: at === 1 ? (width - place.w) / 2 : left, y: top(at) + more };
  });
  const { tile, first } = heroOf(measured);
  const plan: Plan = {
    width,
    height,
    route: route.places,
    edges: route.edges,
    places,
    views: cameraOf(route, places, { width, height, first }),
    ramp: tile === null ? 0.3 : clamp((heroEnd - 40) / height, 0.3, 0.6),
    wordsTop,
  };
  return { plan, shape: drawn.shape };
}

const FIRST_PLACE: Readonly<Record<LandingStepId, PlaceId>> = {
  explore: 1,
  offices: 2,
  campaigns: 4,
  chats: 5,
  activity: 6,
};

/** Where a step stands in the scroll, in windows. */
export function stopOf(route: Route, step: LandingStepId): number {
  return route.stops[route.places.indexOf(FIRST_PLACE[step])] ?? 0;
}
