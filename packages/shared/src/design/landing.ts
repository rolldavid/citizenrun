// The `@citizenrun/shared/landing` entry: the measures and times only the landing has. The app imports
// them from here, so no other page loads them.

/** The room of the landing's headline, by window. */
export const landingWords = { compact: 560, medium: 640, expanded: 860 } as const;

/** The office on the first screen of a narrow window: where the words end over it, and its room. */
export const landingFirst = {
  ends: { compact: 442, medium: 486 },
  room: 40,
  aspect: 1.25,
  least: 188, // lower than this it is not shown
} as const;

/** The measures of its moving scene. */
export const landingScene = {
  tile: { compact: 206, medium: 260, expanded: 310 }, // the office in the hero, at most
  side: { compact: 16, medium: 40 }, // the room at each side of its words and pictures
  object: 480, // a picture at most
  icon: 20,
  // The office over its pin: its width, its picture and the drawing in it, then its lines.
  card: {
    compact: 252,
    medium: 300,
    art: 160,
    artSide: 106,
    gap: 12,
    name: 24,
    line: 18,
    pay: 28,
    below: 16,
  },
  // The office's page and the person's over it; its heights with less and less on it.
  page: {
    band: 176,
    over: 40,
    plate: 70,
    art: 54,
    avatar: 56,
    nameLeft: 88,
    person: 72,
    gap: 10,
    section: 26,
    facts: 88,
    actions: 76,
    whole: 508,
    noFacts: 402,
    noSection: 366,
    least: 284,
    more: 40,
    most: 560,
  },
  room: { head: 68, tile: 36, height: 520, still: 440, withRule: 440 }, // the discussion
  row: { padding: 14, tile: 48, gap: 12, eyebrow: 16, name: 22, line: 18, button: 44 }, // a row of Campaigns
  pin: { width: 44, height: 54, tip: 52 },
  map: { still: 420, drawn: 640 }, // the places round home: in the still page, and as it is drawn once
  fade: 230, // how far under the words' top the ground runs before the map is seen
} as const;

/**
 * A wide window's page: a stage that is scaled to the window and stands in its middle, and what stands
 * on it. Text has its size on the stage and the least it is drawn at.
 */
export const landingWide = {
  width: 1440,
  height: 900,
  least: { width: 1024, height: 560 }, // under it the page is the upright one, or stands still
  left: 100,
  top: 168,
  header: 88,
  mark: 22, // the name at the top: its capitals
  markSide: 33, // the mark beside it, as the logo has it at that height
  field: 440, // the two ways in, not scaled
  button: 60,
  office: { width: 310, x: 1005, y: 196 },
  hero: { room: 840, title: [116, 52], line: [30, 20], lineRoom: 560, lineGap: 28, waysGap: 36 },
  step: { label: [14, 12], labelGap: 20, line: [23, 17], lineGap: 22 },
  // Where each step's words stand, their room, and the size of the headline.
  steps: {
    explore: { x: 100, y: 420, room: 420, title: [104, 48] },
    offices: { x: 100, y: 236, room: 430, title: [76, 40] },
    campaigns: { x: 830, y: 318, room: 520, lineRoom: 400, title: [88, 44] },
    chats: { x: 100, y: 300, room: 405, title: [76, 40] },
    activity: { x: 220, y: 92, room: 1000, title: [96, 48], isCentered: true },
  },
  end: { title: [168, 64], gap: 48 },
  // Its pictures, as they are drawn once.
  tile: { width: 300, height: 372, art: 208, name: 236 },
  page: {
    width: 480,
    height: 604,
    band: 214,
    under: 174,
    person: 72,
    place: 132,
    plate: 88,
    plateTop: 64,
  },
  row: { width: 640, height: 88, buttons: 196, button: 92 },
  room: { width: 460, height: 566, head: 76, send: 34 },
  person: { width: 400, height: 510, band: 256, avatar: 60, name: 148 },
  list: { width: 374, height: 470, line: 76, hidden: 58 }, // what of the list the conversation hides
  stem: { width: 2, height: 1 },
  note: 20,
} as const;

/**
 * The two lights on the landing's ground, in shares of the window's width: where the middle of each
 * stands (`y` from the edge it is nearer to), how far it reaches and its strength on the way there. On
 * a phone and a tablet the light theme has the hero's own.
 */
export const landingLights = {
  wide: { coral: { x: 0.88, y: -0.08, reach: 0.365 }, sky: { x: -0.01, y: -0.07, reach: 0.327 } },
  tall: { coral: { x: 0.66, y: 0.14, reach: 0.577 }, sky: { x: 0.21, y: 0.15, reach: 0.545 } },
  coral: [
    [0, 0.92],
    [0.5, 0.35],
    [1, 0],
  ],
  sky: [
    [0, 0.5],
    [1, 0],
  ],
  inDark: { coral: 0.62, sky: 0.5 },
} as const;

/** The ground in the dark theme: a glow from under its foot. Shares of the box, and the color at each. */
export const landingNight = {
  x: '72%',
  y: '108%',
  rx: '120%',
  ry: '90%',
  stops: [
    ['#3B2BD0', 0],
    ['#1D1C78', 0.34],
    ['#0E1036', 0.66],
    ['#090B22', 1],
  ],
  far: '#090B22',
} as const;

/** The times of the scene. All of a step but its last touch ends within 400. */
export const landingTimes = {
  move: 320, // the object from one place to the next
  page: 300, // a page coming over another
  leave: 70, // what it showed before
  arrive: 120, // what it shows next
  tint: 90,
  words: 200,
  wordsLeave: 90,
  camera: 70, // the map behind it follows the scroll with this much give
  touch: 280, // the last touch of a step, once
} as const;

/** The control points of a page coming over another in the scene. */
export const landingPageEasing = [0.32, 0.4, 0.2, 1] as const;

/** How wide the longest word of the last headline is, in units of its own size, with a little to spare. */
export const LANDING_CLOSE_WORD = 5.5;
