// The `@citizenrun/shared/landing` entry: the measures and times only the landing has. The app imports
// them from here, so no other page loads them.

/** The room of the landing's headline, by window. */
export const landingWords = { compact: 560, medium: 640, expanded: 860 } as const;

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
