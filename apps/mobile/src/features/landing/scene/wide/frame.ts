// What there is to draw at one moment of the wide story: where every part of the scene stands, on a stage
// of 1440 by 900 that is scaled to the window, and how the map of light is seen.
import { landingWide } from '@citizenrun/shared/landing';

import type { LightsFrame } from '@/platform/lights';

import type { Stage } from '../../components/stage';
import type { Quiet } from '../quiet';

import { along, between, clamp, drift, entrance, out, spring, straight } from './curves';
import type { Curve } from './curves';
import type { Camera, WidePlace, WidePlan } from './plan';
import { DOWN, secondsAfter, secondsInto } from './story';
import type { WideStory } from './story';

export type Part = {
  x: number;
  y: number;
  sx: number;
  sy: number;
  o: number;
  /** In degrees, for what stands a little turned. */
  turnX?: number;
  turnY?: number;
};
export type WideFrame = {
  parts: Readonly<Record<string, Part>>;
  /** The scene as a whole. */
  scene: number;
  /** The points up to which the hero's ground and the last one have gone. */
  heroUp: number;
  endUp: number;
  /** How many letters of the last message are typed. */
  typed: number;
  map: Omit<LightsFrame, 'isDark' | 'onSky' | 'onPage'>;
};

export const HOME = [940, 1935] as const;
const TILE_AT = [1560, 1560] as const;
const PIN = [985, 655] as const;
/** The hero's words are gone after this share of a window, and have moved up this much by themselves. */
const LEFT_AFTER = 0.5;
const LEFT_BY = 60;
const WAVES = 430;
const NO_WAVE = 1e5;

/** The sizes the parts are drawn at once. */
export const DRAWN = {
  ...landingWide,
  hero: landingWide.office,
  chips: [560, 710, 834, 970, 1162],
  art: 138,
  mark: 60,
  tap: 88,
  name: 30,
} as const;

type Kind = 'tile' | 'page' | 'row' | 'room';
/** `art` is the drawing's middle and side, `name` the name's corner and size, each from the box's corner. */
type Box = {
  kind: Kind;
  x: number;
  y: number;
  w: number;
  h: number;
  art: readonly [number, number, number];
  name: readonly [number, number, number];
};
const KINDS: readonly Kind[] = ['tile', 'page', 'row', 'room'];

const POINT: Box = {
  kind: 'tile',
  x: PIN[0] - 15,
  y: PIN[1] - 48,
  w: 30,
  h: 37,
  art: [15, 10, 13],
  name: [2, 20, 2],
};
const TILE: Box = {
  kind: 'tile',
  x: 835,
  y: 168,
  w: 300,
  h: 372,
  art: [150, 104, 138],
  name: [20, 206, 21],
};
function pageAt(x: number, y: number, z: number): Box {
  return {
    kind: 'page',
    x,
    y,
    w: 480 * z,
    h: 604 * z,
    art: [408 * z, 108 * z, 66 * z],
    name: [24 * z, 92 * z, 30 * z],
  };
}
const PAGE = pageAt(690, 140, 1);
const PAGE_BACK = pageAt(548, 176, 0.86);
const ROW: Box = {
  kind: 'row',
  x: 100,
  y: 322,
  w: 640,
  h: 88,
  art: [36, 44, 29],
  name: [72, 32, 16],
};
const ROOM: Box = {
  kind: 'room',
  x: 885,
  y: 164,
  w: 460,
  h: 566,
  art: [66, 38, 23],
  name: [94, 18, 15],
};
const NEWS_ROW: Box = { ...ROW, x: 400, y: 640 };

/** Seconds of the way into each place: what the old picture holds goes, the shape changes, the new comes. */
type Act = {
  out: readonly [number, number];
  shape: readonly [number, number];
  in: readonly [number, number];
  curve: Curve;
};
const ACTS: Readonly<Record<WidePlace, Act>> = {
  0: { out: [0, 0], shape: [0, 1], in: [0, 1], curve: out },
  1: { out: [0, 0], shape: [0.72, 1.06], in: [0.86, 1.02], curve: spring },
  2: { out: [0, 0.1], shape: [0.06, 0.42], in: [0.2, 0.33], curve: out },
  3: { out: [0.24, 0.33], shape: [0.27, 0.6], in: [0.36, 0.48], curve: out },
  4: { out: [0.04, 0.12], shape: [0.11, 0.45], in: [0.205, 0.33], curve: out },
  5: { out: [0, 0.09], shape: [0.06, 0.4], in: [0.14, 0.27], curve: out },
  6: { out: [0, 0.08], shape: [0.02, 0.2], in: [9, 10], curve: out },
};
/** Seconds after which the words of a step come, and after which those before it go. */
const WORDS_IN: Readonly<Record<WidePlace, number>> = [0, 0, 0.14, 0.34, 0.36, 0.3, 0];
const WORDS_OUT: Readonly<Record<WidePlace, number>> = [0, 0, 0, 0, 0.02, 0, 0];

type Three = readonly [number, number, number];
const mixThree = (from: Three, to: Three, share: number): [number, number, number] => [
  between(from[0], to[0], share),
  between(from[1], to[1], share),
  between(from[2], to[2], share),
];
function mix(from: Box, to: Box, share: number): Box {
  return {
    kind: to.kind,
    x: between(from.x, to.x, share),
    y: between(from.y, to.y, share),
    w: between(from.w, to.w, share),
    h: between(from.h, to.h, share),
    art: mixThree(from.art, to.art, share),
    name: mixThree(from.name, to.name, share),
  };
}

function cameraAt({ cameras }: WidePlan, at: number): Camera {
  const next = Math.max(
    1,
    cameras.findIndex((each, index) => index > 0 && each.at >= at),
  );
  const to = cameras[at >= (cameras.at(-1)?.at ?? 0) ? cameras.length - 1 : next];
  const from = cameras[at >= (cameras.at(-1)?.at ?? 0) ? cameras.length - 2 : next - 1];
  if (from === undefined || to === undefined) throw new Error('The camera needs a way.');
  const share = drift(clamp((at - from.at) / Math.max(to.at - from.at, 1e-6)));
  const view = { ...from.view };
  for (const key of Object.keys(view) as (keyof Camera)[]) {
    view[key] = between(from.view[key], to.view[key], share);
  }
  view.zoom = Math.exp(between(Math.log(from.view.zoom), Math.log(to.view.zoom), share));
  return view;
}

/** Where a place of the map stands in the window. */
export function placeOn(map: WideFrame['map'], x: number, y: number): [number, number] {
  const [byX, byY] = [(x - map.x) * map.zoom, (y - map.y) * map.zoom];
  const [cos, sin] = [Math.cos(map.turn), Math.sin(map.turn)];
  const [turnedX, turnedY] = [byX * cos - byY * sin, byX * sin + byY * cos];
  const near = map.far / Math.max(map.far + turnedY * Math.sin(map.tilt), 1);
  return [map.ax + turnedX * near, map.ay - turnedY * Math.cos(map.tilt) * near];
}

/** How far the hero's words have left. */
const leftAt = (at: number): number => clamp(at / LEFT_AFTER);

function mapAt(plan: WidePlan, story: WideStory, stage: Stage, quiet: Quiet): WideFrame['map'] {
  const { width, height, scale, left, top } = stage;
  const view = cameraAt(plan, story.camera);
  const news = plan.places.indexOf(5);
  const toEnd = story.camera - plan.last;
  const isNear = toEnd < 0.3;
  const ping = !isNear
    ? clamp((toEnd - 0.5) / 0.5)
    : news >= 0 && story.act >= news
      ? clamp(story.own[5] / 0.7)
      : 0;
  const reach = isNear ? entrance(ping) * 105 : drift(ping) * 5200;
  const isPinging = ping > 0 && ping < 1;
  const wave =
    story.opened < 2.95 ? 4700 * (1 - (1 - clamp((story.opened - 0.2) / 2.7)) ** 1.75) : NO_WAVE;
  const rings: { at: number; width: number; light: number }[] = [];
  for (const turn of [0, 1, 2]) {
    if (wave < NO_WAVE) {
      const at = wave - turn * WAVES;
      const light = clamp(at / 200) * (1 - clamp(at / 3400)) * (0.5 - turn * 0.1);
      rings.push({ at, width: 26 - turn * 5, light });
    }
    if (isPinging) {
      const at = reach - turn * (isNear ? 16 : WAVES);
      rings.push({ at, width: isNear ? 1.1 : 24, light: (1 - ping) * (0.75 - turn * 0.18) });
    }
  }
  return {
    x: HOME[0],
    y: HOME[1],
    zoom: view.zoom * scale,
    ax: left + (view.x + story.x * 12) * scale,
    ay: top + (view.y + story.y * 8) * scale,
    tilt: view.tilt - story.y * 0.022,
    turn: view.turn + story.x * 0.022,
    far: 1500 * scale,
    unit: scale,
    light: view.light,
    lines: view.lines,
    near: view.near,
    dim: view.dim,
    rise: view.rise,
    height: 86 * scale,
    skyTop: height - story.at * height,
    skyBottom: (plan.end - story.at) * height,
    wave,
    ping: reach,
    pingLight: isPinging ? (1 - ping) * 1.1 : 0,
    rings,
    veil: (view.veil < 0 ? -1 : 1) * width * view.at,
    veilShare: Math.abs(view.veil),
    soft: view.soft,
    fog: view.fog,
    // It goes with the words and leaves as they do.
    quiet: { ...quiet, y: quiet.y - story.at * height - leftAt(story.at) * LEFT_BY },
    quietShare: 1 - leftAt(story.at),
  };
}

/** Everything the scene shows at this moment. */
export function wideFrameOf(
  plan: WidePlan,
  story: WideStory,
  stage: Stage,
  letters: number,
  quiet: Quiet,
): WideFrame {
  const { act, own, at } = story;
  const { last, end, places, starts } = plan;
  const parts: Record<string, Part> = {};
  const put = (id: string, x: number, y: number, sx = 1, o = 1, sy = sx): void => {
    parts[id] = { x, y, sx, sy, o: o < 0.004 ? 0 : Math.min(1, o) };
  };
  const into = (place: WidePlace, from: number, to: number, curve: Curve = out): number =>
    along(secondsInto(plan, act, place), from, to, curve);
  const after = (place: WidePlace, from: number, to: number, curve: Curve = straight): number =>
    along(secondsAfter(plan, act, place), from, to, curve);

  const map = mapAt(plan, story, stage, quiet);
  const onStage = (x: number, y: number): [number, number] => {
    const [px, py] = placeOn(map, x, y);
    return [(px - stage.left) / stage.scale, (py - stage.top) / stage.scale];
  };
  const [byX, byY] = [story.x * 9, story.y * 6];
  const camera = story.camera;

  // The hero's own words and card leave with the scroll.
  put('hero', 0, -leftAt(at) * LEFT_BY, 1, 1 - leftAt(at));
  const fold = along(camera, 0.02, 0.36, drift);
  const [foldX, foldY] = fold > 0 ? onStage(TILE_AT[0], TILE_AT[1]) : [0, 0];
  put(
    'office',
    between(DRAWN.hero.x - story.x * 16, foldX - 8, fold),
    between(DRAWN.hero.y - story.y * 11, foldY - 10, fold) - Math.sin(fold * Math.PI) * 40,
    between(1, 0.05, fold),
    1 - clamp(fold * 4 - 3),
  );
  const leaned = entrance(clamp((story.opened - 0.1) / 0.9));
  Object.assign(parts['office'] ?? {}, {
    turnY: (between(-9, 0, fold) + story.x * 4) * leaned,
    turnX: (3 - story.y * 3) * leaned,
  });
  put(
    'glow',
    map.ax,
    map.ay,
    stage.scale * 1.15,
    along(camera, 0.78, 0.96) * (1 - along(camera, last + 0.1, last + 0.3)),
  );

  // 1. The issues, one of them pressed; then the pin.
  const issuesLeft = 1 - after(1, 0, 0.1);
  DRAWN.chips.forEach((x, index) => {
    const come = into(1, index * 0.03, 0.26 + index * 0.03, entrance);
    const press = index === 0 ? into(1, 0.38, 0.44) - into(1, 0.46, 0.56, spring) : 0;
    const back = index === 0 ? 1 : 1 - 0.45 * into(1, 0.48, 0.62);
    put(
      `chip${String(index)}`,
      x + byX,
      78 + (1 - come) * 30 + byY,
      1 - 0.07 * press,
      come * issuesLeft * back,
    );
  });
  put('chosen', 0, 0, 1, into(1, 0.45, 0.5, straight));
  const tap = into(1, 0.44, 0.74);
  put(
    'tap',
    DRAWN.chips[0] + 16,
    56,
    0.2 + tap * 1.5,
    secondsInto(plan, act, 1) > 0.43 ? (1 - tap) * 0.55 : 0,
  );
  const drop = into(1, 0.6, 0.8, spring);
  put(
    'pin',
    PIN[0] - 22 + byX,
    PIN[1] - 50 - (1 - drop) * 70 + byY,
    1,
    into(1, 0.6, 0.65, straight) * issuesLeft,
  );
  put('stem', PIN[0] + byX, 540, 1, into(1, 1.02, 1.14) * issuesLeft, 66);

  // The one object, in every shape it takes.
  const index = clamp(Math.ceil(act - 1e-6), 1, last + 1);
  const place = places[index] ?? 6;
  const ACT = ACTS[place];
  const seconds = (act - (index - 1)) * DOWN[place];
  const page = mix(PAGE, PAGE_BACK, along(own[2], 0.14, 0.5));
  const homeAt = place === 6 ? onStage(HOME[0], HOME[1]) : [0, 0];
  const boxes: Record<WidePlace, Box> = {
    0: POINT,
    1: TILE,
    2: page,
    3: ROW,
    4: ROOM,
    5: NEWS_ROW,
    6: {
      ...ROW,
      x: (homeAt[0] ?? 0) - 20,
      y: (homeAt[1] ?? 0) - 3,
      w: 40,
      h: 5.5,
      art: [2, 2, 2],
      name: [4, 2, 1],
    },
  };
  const from = boxes[places[index - 1] ?? 0];
  const to = boxes[place];
  const raw = clamp((seconds - ACT.shape[0]) / (ACT.shape[1] - ACT.shape[0]));
  const share = ACT.curve(raw);
  const old = 1 - along(seconds, ACT.out[0], ACT.out[1], straight);
  const young = along(seconds, ACT.in[0], ACT.in[1], straight);
  const isGone = act <= 0 || (place === 1 && raw === 0) || (place === 6 && raw >= 1);
  const box = mix(from, to, share);
  box.x += byX;
  box.y += byY;
  const grown = isGone
    ? 0
    : place === 1
      ? clamp(raw * 5)
      : place === 6
        ? 1 - clamp(raw * 2.2 - 0.3)
        : 1;
  const isSame = from.kind === to.kind;
  /** A page is uncovered by its own lower edge: its frame moves, and what it holds moves against it. */
  const uncover = (
    id: string,
    x: number,
    y: number,
    z: number,
    h: number,
    full: number,
    o: number,
  ): void => {
    const up = Math.max(0, full - h / z);
    put(id, x, y - up * z, z, o);
    put(`${id}In`, 0, up, 1, 1);
  };
  for (const kind of KINDS) {
    const { width, height } = DRAWN[kind];
    if (kind !== from.kind && kind !== to.kind) continue;
    const isNew = kind === to.kind;
    const plate = isSame ? 1 : isNew ? clamp(raw * 4) : raw < 1 ? 1 : 0;
    put(`${kind}Plate`, box.x, box.y, box.w / width, plate * grown, box.h / height);
    const held = isSame ? (place === 1 ? young : place === 6 ? old : 1) : isNew ? young : old;
    const o = isGone ? 0 : held;
    if (kind === 'page' || kind === 'room')
      uncover(kind, box.x, box.y, box.w / width, box.h, height, o);
    else put(kind, box.x, box.y, box.w / width, o);
  }
  // The tile's tinted top becomes the page's sky, and the page's sky goes before it is a row.
  const tileTop = place === 1 || (place === 2 && raw < 1) ? 1 : 0;
  const pageTop = place === 2 ? clamp(raw * 3) : place === 3 ? 1 - clamp(raw * 3.2) : 0;
  const topShare = {
    tile: DRAWN.tile.art / DRAWN.tile.height,
    page: DRAWN.page.band / DRAWN.page.height,
  };
  const topHeight =
    box.h *
    (place === 1
      ? topShare.tile
      : place === 2
        ? between(topShare.tile, topShare.page, share)
        : topShare.page);
  put(
    'tileTop',
    box.x,
    box.y,
    box.w / DRAWN.tile.width,
    tileTop * grown,
    topHeight / DRAWN.tile.art,
  );
  put(
    'pageTop',
    box.x,
    box.y,
    box.w / DRAWN.page.width,
    pageTop * grown,
    topHeight / DRAWN.page.band,
  );
  // The drawing and the name are the same ones all the way; into the row the drawing changes in its place.
  const artAt: Three =
    place === 3
      ? [
          box.w - (from.w - from.art[0]) * between(1, 0.8, share),
          Math.min(from.art[1], box.h / 2),
          between(from.art[2], 48, share),
        ]
      : mixThree(from.art, to.art, place === 2 ? out(clamp(raw * 2.3)) : share);
  const nameAt = mixThree(
    from.name,
    to.name,
    place > 1 && place < 6 ? out(clamp(raw * 1.5)) : share,
  );
  const picture = isGone
    ? 0
    : place === 1
      ? young
      : place === 2
        ? 1
        : place === 3
          ? 1 - clamp(young * 2)
          : 0;
  const mark = isGone || place < 3 ? 0 : place === 3 ? young : place === 6 ? old : 1;
  const artScale = artAt[2] / DRAWN.art;
  put('art', box.x + artAt[0] - artAt[2] / 2, box.y + artAt[1] - artAt[2] / 2, artScale, picture);
  const markAt = place === 3 ? to.art : artAt;
  put(
    'mark',
    box.x + markAt[0] - markAt[2] / 2,
    box.y + markAt[1] - markAt[2] / 2,
    markAt[2] / DRAWN.mark,
    mark,
  );
  const white = place === 2 ? clamp(raw * 8 - 1.5) : place === 3 ? 1 - clamp(raw * 3.6 - 0.3) : 0;
  const ink = isGone ? 0 : place === 1 ? young : place === 6 ? old : 1;
  const nameScale = nameAt[2] / DRAWN.name;
  put('name', box.x + nameAt[0], box.y + nameAt[1], nameScale, white < 1 ? ink : 0);
  put('nameWhite', box.x + nameAt[0], box.y + nameAt[1], nameScale, ink * white);

  // 2. The holder's row is lifted out, moves aside and opens: it is their own page.
  const own2 = own[2];
  const pageScale = page.w / DRAWN.page.width;
  const left2 = act > 2 ? after(2, 0, 0.11) : 0;
  const isOut = act > 1.999 && act < 3 && own2 > 0.11 ? 1 - left2 : 0;
  put(
    'chosenRow',
    0,
    0,
    1,
    along(own2, 0, 0.08, straight) * (1 - along(own2, 0.1, 0.12, straight)),
  );
  put('holder', 0, 0, 1, act === 2 && own2 > 0.11 ? along(own2, 0.5, 0.66, straight) : 1);
  const aside = along(own2, 0.12, 0.38);
  const open = along(own2, 0.3, 0.6);
  const personX = between(page.x + 16 * pageScale, 953, aside) + byX * 1.4 + left2 * 26;
  const personY = between(page.y + DRAWN.page.under * pageScale, 236, open) + byY * 1.4;
  const personW = between(448 * pageScale, DRAWN.person.width, aside);
  const personH = between(DRAWN.page.person * pageScale, DRAWN.person.height, open);
  const personScale = personW / DRAWN.person.width;
  put('personPlate', personX, personY, personScale, isOut, personH / DRAWN.person.height);
  uncover(
    'person',
    personX,
    personY,
    personScale,
    personH,
    DRAWN.person.height,
    isOut * along(own2, 0.355, 0.47, straight),
  );
  put(
    'personRow',
    personX,
    personY,
    personW / 448,
    isOut * (1 - along(own2, 0.29, 0.37, straight)),
  );

  // 3. Follow is pressed; the page becomes the first row, and only then the list comes to it.
  const press = into(3, 0.03, 0.08) - into(3, 0.1, 0.2, spring);
  put('follow', 0, 0, 1 - 0.06 * press, 1);
  put(
    'following',
    0,
    0,
    1.08 - 0.08 * into(3, 0.1, 0.22, spring),
    secondsInto(plan, act, 3) > 0.09 ? 1 : 0,
  );
  const listLeft = 1 - after(3, 0.03, 0.12);
  const list = [
    ['listTitle', 234, 0.52, -22],
    ['second', 424, 0.55, 34],
    ['third', 526, 0.59, 34],
  ] as const;
  for (const [id, top, start, by] of list) {
    const come = into(3, start, start + 0.26, entrance);
    put(
      id,
      100 + byX,
      top + (1 - come) * by + byY,
      1,
      into(3, start, start + 0.14, straight) * listLeft,
    );
  }
  const discuss = into(4, 0, 0.05) - into(4, 0.06, 0.13);
  put('discuss', 0, 0, 1 - 0.07 * discuss, 1);

  // 4. The conversation: its last message and the answer come once, when it stands.
  const chats = into(4, 0.47, 0.72);
  put(
    'chats',
    562 - (1 - chats) * 22 + byX * 0.5,
    212 + byY * 0.5,
    1,
    into(4, 0.47, 0.57, straight) * (1 - after(4, 0, 0.09)),
  );
  const said = along(own[4], 0.2, 0.46, spring);
  put('said', 0, (1 - said) * 22, 0.94 + 0.06 * said, along(own[4], 0.2, 0.28, straight));
  const sent = along(own[4], 0.8, 1.02, spring);
  put('send', 0, 0, sent, clamp(sent * 2));

  // 5. The news in its own place, and the row it speaks of.
  const isNews = places.includes(5) && act >= places.indexOf(5);
  const newsLeft = 1 - after(5, 0, 0.09);
  const news = into(5, 0.48, 0.76, spring);
  put(
    'news',
    400 + byX * 1.4,
    398 + (1 - news) * 34 + byY * 1.4,
    1,
    into(5, 0.48, 0.56, straight) * newsLeft,
  );
  const more = along(own[5], 0.42, 0.68, entrance);
  put(
    'moreNews',
    400 + byX,
    500 + (1 - more) * 30 + byY,
    0.95,
    isNews ? along(own[5], 0.42, 0.52, straight) * newsLeft : 0,
  );
  put('chosenNews', 0, 0, 1, isNews ? along(own[5], 0.2, 0.36, straight) * newsLeft : 0);

  // The words: each line a little after the one over it.
  const leaves = 1 - clamp((at - (end - 0.64)) / 0.1);
  places.forEach((id, step) => {
    if (id === 0 || id === 6) return;
    const come =
      id === 1 ? entrance(story.first) : into(id, WORDS_IN[id], WORDS_IN[id] + 0.4, entrance);
    const next = places[step + 1] ?? 6;
    const go = after(id, WORDS_OUT[next], WORDS_OUT[next] + 0.11);
    const whole = (id === 1 ? clamp((at - 0.5) / 0.06) : clamp((at - 0.86) / 0.08)) * leaves;
    const [start = 0, stop = start + 1] = [starts[step], starts[step + 1]];
    const up = -go * 26 - clamp((at - (start - 0.6)) / (stop - start)) * 34;
    for (const row of [0, 1, 2]) {
      const line = clamp(come * 1.5 - row * 0.16);
      put(
        `words${String(id)}${String(row)}`,
        0,
        up + (1 - line) * (34 + 26 * row),
        1,
        line * line * (1 - go) * whole,
      );
    }
  });
  const closing = along(camera, last + 0.55, last + 0.9, entrance);
  put('end', 0, (1 - closing) * 60, 0.94 + 0.06 * closing, closing);

  return {
    parts,
    scene: clamp((at - 0.86) / 0.08) * leaves,
    heroUp: at * stage.height,
    endUp: (at - end) * stage.height,
    typed: Math.round(clamp((own[4] - 0.75) / 0.4) * letters),
    map,
  };
}
