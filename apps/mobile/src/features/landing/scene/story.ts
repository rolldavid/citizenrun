// The upright scene's story, apart from how it is drawn: one object goes from place to place while the
// reader scrolls, and one camera follows the scroll over one map. Every function here is a worklet that
// is handed what it reads, so the whole of it runs on the thread that scrolls, and in a test.
//
// Two rules hold everywhere (story.test.ts). Nothing moves against the direction of the last scroll, and
// what leaves is gone before what comes takes its place. A step is whole 0.4 seconds after the scroll
// stops, wherever it stops.

import { motion } from '@citizenrun/shared';
import { landingPageEasing as PAGE, landingTimes as MS } from '@citizenrun/shared/landing';

/** Where the object can be: 0 the hero, 1 the card on its pin, 2 the office, 3 the person, 4 the row in Campaigns, 5 the discussion, 6 the notice, 7 the end. */
export type PlaceId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const PLACES = 8;

export type Box = { x: number; y: number; w: number; h: number };
/** A point and a scale: of the name against its own size, of the drawing as its side. */
export type Pose = { x: number; y: number; s: number };
/** One place: its box in the window, and where the name and the drawing stand in it. */
export type Place = Box & { name: Pose; art: Pose };

/** A camera at a moment of the scroll: where home stands in the window, how near and how steep. */
export type View = { at: number; x: number; y: number; zoom: number; tilt: number };

/** Everything the story reads and never changes until the window does. */
export type Plan = {
  width: number;
  height: number;
  /** The places the story goes through, in order. */
  route: readonly PlaceId[];
  /** The scroll, in windows, past which the next place of the route begins. */
  edges: readonly number[];
  /** By place. The hero and the end have none of their own and repeat a neighbor's. */
  places: readonly Place[];
  views: readonly View[];
  /** From where on the hero's ground runs ahead of the words on it. */
  ramp: number;
  /** How far down the window the words of a step start. */
  wordsTop: number;
};

/** By place: which step's words belong to it, from 1; 0 for none. */
export const WORDS_OF = [0, 1, 2, 2, 3, 4, 5, 0] as const;

export type Story = {
  place: PlaceId;
  from: PlaceId;
  want: PlaceId;
  /** Seconds since the object set out for its place. */
  time: number;
  box: Box;
  boxFrom: Box;
  name: Pose;
  nameFrom: Pose;
  art: Pose;
  artFrom: Pose;
  plates: number[];
  contents: number[];
  words: number[];
  /** How white the name is, and how much of the large drawing and of the small one is seen. */
  white: number;
  drawing: number;
  glyph: number;
  /** The person's page over the office's: which way it goes, and how far it has come. */
  slide: -1 | 0 | 1;
  slid: number;
  /** The object grows out of its pin or goes back into it, its contents with it. */
  scaled: boolean;
  second: number;
  veil: number;
  camera: number;
  scroll: number;
  farthest: number;
  direction: -1 | 1;
  /** Seconds since the last touch of a place began, by place; -1 before it. */
  touched: number[];
};

const { out: OUT, entrance: ENTRANCE } = motion.easing;
/** The same times in seconds. */
const MOVE = MS.move / 1000;
const SLIDE = MS.page / 1000;
const LEAVE = MS.leave / 1000;
const ARRIVE = MS.arrive / 1000;
const TINT = MS.tint / 1000;
const SAY = MS.words / 1000;
const HUSH = MS.wordsLeave / 1000;
/** The scroll has to come back this much, in windows, before a place gives way to the one before it. */
export const HOLD = 0.012;
const TURN = 0.03;
const TOUCH = 1.6;
const CAMERA = MS.camera / 1000;
/** A leap farther than this, in windows, is no scroll: everything stands where it leads at once. */
const LEAP = 1.9;

export function clamp(value: number, low: number, high: number): number {
  'worklet';
  return Math.min(high, Math.max(low, value));
}
function mix(a: number, b: number, share: number): number {
  'worklet';
  return a + (b - a) * share;
}
function near(value: number, goal: number, step: number): number {
  'worklet';
  return value < goal ? Math.min(goal, value + step) : Math.max(goal, value - step);
}
/** A cubic bezier's height at `x`, as a CSS timing function reads one. */
function bezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  'worklet';
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let t = x;
  for (let turn = 0; turn < 6; turn += 1) {
    const u = 1 - t;
    const off = 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t - x;
    const slope = 3 * u * u * x1 + 6 * u * t * (x2 - x1) + 3 * t * t * (1 - x2);
    if (Math.abs(slope) < 1e-5) break;
    t = clamp(t - off / slope, 0, 1);
  }
  const u = 1 - t;
  return 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t;
}
function easeOut(x: number): number {
  'worklet';
  return bezier(...OUT, x);
}
export function easeEntrance(x: number): number {
  'worklet';
  return bezier(...ENTRANCE, x);
}
function easePage(x: number): number {
  'worklet';
  return bezier(...PAGE, x);
}
function mixBox(a: Box, b: Box, share: number): Box {
  'worklet';
  return {
    x: mix(a.x, b.x, share),
    y: mix(a.y, b.y, share),
    w: mix(a.w, b.w, share),
    h: mix(a.h, b.h, share),
  };
}
function mixPose(a: Pose, b: Pose, share: number): Pose {
  'worklet';
  return { x: mix(a.x, b.x, share), y: mix(a.y, b.y, share), s: mix(a.s, b.s, share) };
}

/** The camera at a moment of the scroll. */
export function viewAt(views: readonly View[], at: number): View {
  'worklet';
  let next = 1;
  while (next < views.length - 1 && at > (views[next]?.at ?? 0)) next += 1;
  const a = views[next - 1];
  const b = views[next];
  if (a === undefined || b === undefined) return { at, x: 0, y: 0, zoom: 1, tilt: 0 };
  const t = clamp((at - a.at) / Math.max(1e-6, b.at - a.at), 0, 1);
  const share = t * t * (3 - 2 * t);
  return {
    at,
    x: mix(a.x, b.x, share),
    y: mix(a.y, b.y, share),
    zoom: a.zoom * Math.pow(b.zoom / a.zoom, share),
    tilt: mix(a.tilt, b.tilt, share),
  };
}

/** How far the hero's ground has gone up, in windows: with the words on it, and ahead of them later. */
export function groundUp(plan: Plan, at: number): number {
  'worklet';
  const edge = plan.edges[0] ?? 1;
  const share = clamp((at - plan.ramp) / (edge - plan.ramp), 0, 1);
  return clamp(at + (1 - edge) * share * share, 0, 1);
}

function indexOf(plan: Plan, place: PlaceId): number {
  'worklet';
  for (let index = 0; index < plan.route.length; index += 1) {
    if (plan.route[index] === place) return index;
  }
  return 0;
}

/** The place the scroll asks for. */
function wanted(plan: Plan, current: PlaceId, scroll: number): PlaceId {
  'worklet';
  let index = indexOf(plan, current);
  while (index < plan.edges.length && scroll > (plan.edges[index] ?? 0) + HOLD) index += 1;
  while (index > 0 && scroll < (plan.edges[index - 1] ?? 0) - HOLD) index -= 1;
  return plan.route[index] ?? 0;
}

function placeOf(plan: Plan, place: PlaceId): Place {
  'worklet';
  return (
    plan.places[place] ?? {
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      name: { x: 0, y: 0, s: 1 },
      art: { x: 0, y: 0, s: 1 },
    }
  );
}

/** A place's box at a share of its size, round its middle. */
function scaledBox(place: Place, scale: number): Box {
  'worklet';
  return {
    x: place.x + (place.w * (1 - scale)) / 2,
    y: place.y + (place.h * (1 - scale)) / 2,
    w: place.w * scale,
    h: place.h * scale,
  };
}
/** Where the name or the drawing of a place stands in the window. */
function poseIn(box: Box, pose: Pose, scale: number): Pose {
  'worklet';
  return { x: box.x + pose.x * scale, y: box.y + pose.y * scale, s: pose.s * scale };
}

const AT_PIN = 0.1;
/** The card as it is over its pin before it has grown. */
function boxAtPin(plan: Plan, camera: number): Box {
  'worklet';
  const card = placeOf(plan, 1);
  const home = viewAt(plan.views, camera);
  return {
    x: home.x - (card.w * AT_PIN) / 2,
    y: home.y - 50 - card.h * AT_PIN,
    w: card.w * AT_PIN,
    h: card.h * AT_PIN,
  };
}

function zeros(): number[] {
  'worklet';
  return [0, 0, 0, 0, 0, 0, 0, 0];
}

function isOff(place: PlaceId): boolean {
  'worklet';
  return place === 0 || place === 7;
}
function isPage(place: PlaceId): boolean {
  'worklet';
  return place === 2 || place === 3;
}

/** Puts everything where the scroll is, at once: a first look, a new window, a leap. */
export function standAt(plan: Plan, scroll: number, before: Story | null): Story {
  'worklet';
  let index = 0;
  while (index < plan.edges.length && scroll > (plan.edges[index] ?? 0)) index += 1;
  const place = plan.route[index] ?? 0;
  const there = placeOf(plan, place);
  const box: Box = { x: there.x, y: there.y, w: there.w, h: there.h };
  const name = poseIn(box, there.name, 1);
  const art = poseIn(box, there.art, 1);
  const shown = isOff(place) ? 0 : 1;
  const plates = zeros();
  const contents = zeros();
  const words = zeros();
  plates[place] = shown;
  contents[place] = shown;
  words[WORDS_OF[place]] = 1;
  words[0] = 0;
  const touched = [-1, -1, -1, -1, -1, -1, -1, -1];
  for (let id = 1; id < 7; id += 1) {
    touched[id] = id <= place || (before?.touched[id] ?? -1) >= 0 ? TOUCH : -1;
  }
  return {
    place,
    from: place,
    want: place,
    time: MOVE,
    box,
    boxFrom: box,
    name,
    nameFrom: name,
    art,
    artFrom: art,
    plates,
    contents,
    words,
    white: isPage(place) ? 1 : 0,
    drawing: place < 3 ? 1 : 0,
    glyph: place > 3 ? 1 : 0,
    slide: 0,
    slid: 0,
    scaled: false,
    second: place === 4 ? 1 : 0,
    veil: place === 7 ? 0 : 1,
    camera: scroll,
    scroll,
    farthest: scroll,
    direction: before?.direction ?? 1,
    touched,
  };
}

/** The object sets out for `place`. */
function setOut(story: Story, plan: Plan, place: PlaceId): void {
  'worklet';
  const from = story.place;
  story.from = from;
  story.time = 0;
  story.scaled = false;
  story.boxFrom = story.box;
  story.nameFrom = story.name;
  story.artFrom = story.art;
  if (isOff(place)) {
    story.place = place;
    story.scaled = from === 1 && place === 0;
    return;
  }
  const there = placeOf(plan, place);
  if (isOff(from)) {
    const scale = place === 1 ? AT_PIN : 0.95;
    const box = place === 1 ? boxAtPin(plan, story.camera) : scaledBox(there, scale);
    story.box = box;
    story.boxFrom = box;
    story.nameFrom = poseIn(box, there.name, scale);
    story.artFrom = poseIn(box, there.art, scale);
    story.name = story.nameFrom;
    story.art = story.artFrom;
    story.scaled = true;
    story.plates = zeros();
    story.contents = zeros();
    story.white = isPage(place) ? 1 : 0;
    story.drawing = place < 3 ? 1 : 0;
    story.glyph = place > 3 ? 1 : 0;
  }
  story.place = place;
  if (place > 3 && story.glyph === 0) {
    story.artFrom = poseIn(there, there.art, 1);
    story.art = story.artFrom;
    story.drawing = 0;
  }
}

/** The person's page comes over the office's, as the app opens a page. Answers whether it moved. */
function slidePage(story: Story, plan: Plan, dt: number): boolean {
  'worklet';
  if (story.slide === 0) return false;
  const leaves = !isPage(story.want);
  if (!leaves) story.slide = story.want === 3 ? 1 : -1;
  story.slid = clamp(story.slid + ((story.slide * dt) / SLIDE) * (leaves ? 3 : 1), 0, 1);
  const over = story.slid >= 1;
  if (!over && story.slid > 0) return true;
  story.slide = 0;
  story.place = over ? 3 : 2;
  story.plates[3] = over ? 1 : 0;
  story.contents[3] = over ? 1 : 0;
  if (over) {
    const there = placeOf(plan, 3);
    story.plates[2] = 0;
    story.contents[2] = 0;
    story.drawing = 0;
    story.time = MOVE;
    story.box = { x: there.x, y: there.y, w: there.w, h: there.h };
    story.name = poseIn(there, there.name, 1);
    story.art = poseIn(there, there.art, 1);
  }
  return true;
}

function turnTo(story: Story, plan: Plan): boolean {
  'worklet';
  if (story.slide !== 0 || story.want === story.place) return false;
  if (story.place === 2 && story.want === 3) {
    story.slide = 1;
    story.slid = 0;
  } else if (story.place === 3 && story.want === 2 && story.time >= MOVE) {
    const there = placeOf(plan, 2);
    story.slide = -1;
    story.slid = 1;
    story.place = 2;
    story.plates = zeros();
    story.contents = zeros();
    story.plates[2] = 1;
    story.contents[2] = 1;
    story.plates[3] = 1;
    story.contents[3] = 1;
    story.white = 1;
    story.drawing = 1;
    story.glyph = 0;
    story.box = { x: there.x, y: there.y, w: there.w, h: there.h };
    story.name = poseIn(there, there.name, 1);
    story.art = poseIn(there, there.art, 1);
  } else {
    setOut(story, plan, story.want);
  }
  return true;
}

/** The box, the name and the drawing on their way. */
function travel(story: Story, plan: Plan, base: PlaceId): void {
  'worklet';
  const { time } = story;
  if (isOff(base)) {
    if (!story.scaled) return;
    const card = placeOf(plan, 1);
    const pin = boxAtPin(plan, story.camera);
    const share = clamp(time / 0.2, 0, 1);
    story.box = mixBox(story.boxFrom, pin, share);
    story.name = mixPose(story.nameFrom, poseIn(pin, card.name, AT_PIN), share);
    story.art = mixPose(story.artFrom, poseIn(pin, card.art, AT_PIN), share);
    return;
  }
  const there = placeOf(plan, base);
  const share = story.scaled
    ? easeEntrance(time / MOVE)
    : easeOut(clamp((time - 0.03) / (MOVE - 0.03), 0, 1));
  const early = story.scaled ? share : easeOut(clamp((time * 1.7) / MOVE, 0, 1));
  const nameShare =
    base === 1 && !story.scaled ? easeOut(clamp((time - 0.06) / 0.17, 0, 1)) : share;
  story.box = mixBox(story.boxFrom, there, share);
  story.name = mixPose(story.nameFrom, poseIn(there, there.name, 1), nameShare);
  story.art = mixPose(story.artFrom, poseIn(there, there.art, 1), base === 2 ? early : share);
}

/** What the object shows: what leaves is gone before what comes is there. */
function change(story: Story, dt: number, base: PlaceId): void {
  'worklet';
  const off = isOff(base);
  const slides = story.slide !== 0;
  let leaving = false;
  for (let id = 1; id < 7; id += 1) {
    if (id === base || (slides && id === 3)) continue;
    const next = near(story.contents[id] ?? 0, 0, dt / LEAVE);
    story.contents[id] = next;
    if (next > 0) leaving = true;
  }
  if (!off) {
    if (story.scaled || (!leaving && story.time > 0.18)) {
      story.contents[base] = near(story.contents[base] ?? 0, 1, dt / (story.scaled ? 0.1 : ARRIVE));
    }
    story.plates[base] = near(story.plates[base] ?? 0, 1, dt / 0.08);
  }
  const covered = off || story.plates[base] === 1;
  const waits = off && story.scaled && story.time < 0.08;
  for (let id = 1; id < 7; id += 1) {
    if (id === base || (slides && id === 3) || !covered || waits) continue;
    story.plates[id] = near(story.plates[id] ?? 0, 0, dt / (off ? 0.1 : 0.08));
  }
  if (!off) {
    story.white = near(story.white, isPage(base) ? 1 : 0, dt / TINT);
    story.drawing = near(story.drawing, base < 3 ? 1 : 0, dt / TINT);
    const holds = story.from === 3 && story.time < 0.12;
    if (base <= 3) story.glyph = near(story.glyph, 0, dt / TINT);
    else if (!holds) story.glyph = near(story.glyph, 1, dt / TINT);
  }
  const isRow = story.place === 4 && !slides;
  story.second = near(
    story.second,
    isRow && story.contents[4] === 1 ? 1 : 0,
    dt / (story.place === 4 ? 0.16 : LEAVE),
  );
}

function speak(story: Story, plan: Plan, dt: number): void {
  'worklet';
  const step = WORDS_OF[story.want];
  let talking = false;
  for (let id = 1; id < 6; id += 1) {
    if (id === step) continue;
    const next = near(story.words[id] ?? 0, 0, dt / HUSH);
    story.words[id] = next;
    if (next > 0) talking = true;
  }
  const clear = (1 - groundUp(plan, story.camera)) * plan.height < plan.wordsTop - 4;
  if (step > 0 && !talking && story.veil === 1 && (step > 1 || clear)) {
    story.words[step] = near(story.words[step] ?? 0, 1, dt / SAY);
  }
  story.veil = near(story.veil, story.want === 7 && !talking ? 0 : 1, dt / 0.16);
}

function sum(values: readonly number[]): number {
  'worklet';
  let total = 0;
  for (let index = 0; index < values.length; index += 1)
    total += (values[index] ?? 0) * (index + 1);
  return total;
}

/** A number that changes whenever anything of the story does. */
function traceOf(story: Story): number {
  'worklet';
  return (
    sum(story.plates) +
    11 * sum(story.contents) +
    101 * sum(story.words) +
    1009 * sum(story.touched) +
    3 * story.white +
    5 * story.drawing +
    7 * story.glyph +
    13 * story.second +
    17 * story.veil +
    19 * story.slid +
    23 * story.time +
    29 * story.camera +
    31 * story.scroll
  );
}

/**
 * Goes on by `dt` seconds with the scroll at `scroll` windows. Changes `story` and answers it, or a new
 * one after a leap; `moved` says whether there is anything to draw.
 */
export function goOn(
  story: Story,
  plan: Plan,
  scroll: number,
  dt: number,
): { story: Story; moved: boolean } {
  'worklet';
  if (Math.abs(scroll - story.scroll) > LEAP) {
    const direction = scroll > story.scroll ? 1 : -1;
    const next = standAt(plan, scroll, story);
    next.direction = direction;
    return { story: next, moved: true };
  }
  const before = traceOf(story);
  story.scroll = scroll;
  if ((scroll - story.farthest) * story.direction > 0) {
    story.farthest = scroll;
  } else if ((story.farthest - scroll) * story.direction > TURN) {
    story.direction = story.direction === 1 ? -1 : 1;
    story.farthest = scroll;
  }
  story.want = wanted(plan, story.want, scroll);
  story.camera =
    Math.abs(scroll - story.camera) < 4e-4
      ? scroll
      : story.camera + (scroll - story.camera) * (1 - Math.exp(-dt / CAMERA));
  const turned = slidePage(story, plan, dt) || turnTo(story, plan);
  const base: PlaceId = story.slide === 0 ? story.place : 2;
  const travels = story.time < MOVE;
  if (travels) story.time = Math.min(MOVE, story.time + dt);
  if (travels || turned) travel(story, plan, base);
  change(story, dt, base);
  speak(story, plan, dt);
  for (let id = 1; id < 7; id += 1) {
    const since = story.touched[id] ?? -1;
    if (since >= 0) story.touched[id] = Math.min(TOUCH, since + dt);
    else if (story.place === id && story.slide === 0 && story.contents[id] === 1) {
      story.touched[id] = 0;
    }
  }
  return { story, moved: turned || traceOf(story) !== before };
}

/** How far an object's part is drawn: a place in the window, a scale each way and how much is seen. */
export type Drawn = { x: number; y: number; sx: number; sy: number; o: number };

export type Frame = {
  /** The scroll, in windows. */
  at: number;
  view: View;
  /** How much of the country and of the lines round home is seen. */
  country: number;
  home: number;
  /** How far up the hero's ground has gone, in points. */
  up: number;
  pin: number;
  plates: Drawn[];
  contents: Drawn[];
  second: Drawn;
  veil: number;
  name: Pose;
  nameDark: number;
  nameWhite: number;
  /** The name on the person's page, which stands over it. */
  nameOver: number;
  art: Pose;
  drawing: number;
  glyph: number;
  /** By step, from 1: how far off its place, and how much of it is seen. */
  words: { y: number; o: number }[];
  /** By place: seconds since its last touch began. */
  touched: number[];
  /** The person's page holds the name itself while it slides. */
  sliding: boolean;
};

const NEAR_ZOOM = 3.2;

/** What there is to draw. */
export function frameOf(story: Story, plan: Plan): Frame {
  'worklet';
  const view = viewAt(plan.views, story.camera);
  const first = plan.views[0]?.zoom ?? view.zoom;
  const nearness = Math.log(view.zoom / first) / Math.log(NEAR_ZOOM / first);
  const slides = story.slide !== 0;
  const plates: Drawn[] = [];
  const contents: Drawn[] = [];
  let shown = 0;
  for (let id = 0; id < PLACES; id += 1) {
    const place = placeOf(plan, id as PlaceId);
    const isSliding = slides && id === 3;
    const box = isSliding ? placeOf(plan, 2) : story.box;
    const scale = story.scaled ? story.box.w / place.w : 1;
    const off = isSliding ? (1 - easePage(story.slid)) * (plan.width - place.x + 30) : 0;
    const plate = isSliding ? 1 : (story.plates[id] ?? 0);
    if (plate > shown) shown = plate;
    plates.push({ x: box.x + off, y: box.y, sx: box.w / place.w, sy: box.h / place.h, o: plate });
    contents.push({
      x: box.x + off,
      y: box.y,
      sx: isSliding ? 1 : scale,
      sy: isSliding ? 1 : scale,
      o: isSliding ? 1 : (story.contents[id] ?? 0),
    });
  }
  const over = !slides && (story.plates[3] ?? 0) > 0;
  const row = placeOf(plan, 4);
  const lift = story.place === 4 ? 14 * (1 - easeEntrance(story.second)) : 0;
  const words: { y: number; o: number }[] = [];
  const said = WORDS_OF[story.want];
  for (let id = 0; id < 6; id += 1) {
    const o = story.words[id] ?? 0;
    const off = (id === said ? 16 : -8) * story.direction * (1 - easeEntrance(o));
    words.push({ y: off, o });
  }
  return {
    at: story.scroll,
    view,
    country: 1 - clamp((nearness - 0.42) / 0.3, 0, 1),
    home: clamp((nearness - 0.45) / 0.35, 0, 1),
    up: groundUp(plan, story.camera) * plan.height,
    pin: story.want > 0 ? clamp((nearness - 0.85) / 0.15, 0, 1) : 0,
    plates,
    contents,
    second: { x: row.x, y: story.box.y + row.h + 10 + lift, sx: 1, sy: 1, o: story.second },
    veil: story.veil,
    name: story.name,
    nameDark: shown * (1 - story.white),
    nameWhite: over ? 0 : shown * story.white,
    nameOver: over ? shown * story.white : 0,
    art: story.art,
    drawing: shown * story.drawing * (over && story.place !== 3 ? 1 - (story.plates[3] ?? 0) : 1),
    glyph: shown * story.glyph,
    words,
    touched: story.touched.slice(),
    sliding: slides,
  };
}
