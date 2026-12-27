// CARD-canvas: every number a canvas uses for a font size, a stroke width or a step table.
// Lint rule citizenrun/tokens-only is off in this file.

/** Plus Jakarta Sans cap height in em: 745 of 1000 units, the same in the four files. */
export const CAP_HEIGHT = 0.745;

export const CANVAS = {
  width: 1080,
  height: 1350, // one reference canvas, 4:5
  margin: 66,
  measure: 948, // 1080 - 2 x 66
  heroMinHeight: 640, // office page hero
  preview: { width: 1200, height: 630 }, // D-274
  minType: 40,
  thumbnailMinType: 72, // smallest type on a feed canvas and on a thumbnail
  // False only when a phone draws tracked text unlike the server.
  trackingEnabled: false, // D-837: Android shifts tracked text by half its spacing
  photoSlotEnabled: false, // the photo variant: off until the ten-portrait test passes
  track: { number: -0.03, title: -0.02, statement: -0.025, headline: -0.02, caps: 0.04 }, // em
  stroke: { keyline: 3, pager: 4, thumbRule: 5 },
  // The rx of each rounded rectangle; a pill of another height takes half its height.
  radius: {
    tile: 18,
    thumbTile: 36,
    gridIssue: 37,
    gridLevel: 26,
    pill: 32,
    plate: 28,
    stat: 40,
    panel: 56,
    thumbPanel: 96,
  },
  ring: { stroke: 34, face: 8 }, // the Deadline ring's track and arc; the edge of a round picture
  // The angle of each gradient a canvas declares, in degrees, as CSS counts them.
  gradient: { wash: 120, ring: 135, featured: 120 },
  // The coral glow of a poster: its radius in units, its alpha at the centre, the share of the
  // radius where it reaches 0, and the alpha text keeps out of.
  glow: { radius: 320, peak: 0.9, fadeAt: 1, textLimit: 0.4 },
  // The violet glow of a shared thing's wash, wide and quiet enough for text to stand on; `tile` in a grid.
  washGlow: { radius: 560, tile: 470, behindHead: 300, peak: 0.34, fadeAt: 1 },
  type: {
    hero: { min: 110, max: 184 }, // the figure in its tile: fitted, not stepped
    heroThumb: { min: 164, max: 264 },
    heroAbout: 64, // the estimate word before the figure
    heroUnknown: [112, 96, 84], // the unknown phrase in the figure's place, one line (PC7A-12)
    titleNumber: { min: 150, max: 280 }, // a title page's figure
    ringNumber: [170, 136, 104], // the day count in the ring
    // [size, max lines]; line step size + 4
    title: [
      [92, 2],
      [76, 3],
      [64, 3],
      [64, 4],
      [60, 4],
      [50, 5],
    ],
    // line step round(size x 0.96)
    statement: [
      [150, 3],
      [124, 3],
      [104, 4],
    ],
    // line step round(size x 1.04)
    headline: [
      [112, 4],
      [96, 4],
      [84, 5],
    ],
    // New filing (PC7A-20)
    headlineFiling: [
      [112, 3],
      [96, 4],
      [84, 4],
      [72, 5],
    ],
    // Nationwide story (PC7A-20)
    headlineStory: [
      [112, 3],
      [96, 3],
      [84, 4],
      [72, 4],
    ],
    // line step round(size x 1.04)
    titlePage: [
      [96, 3],
      [84, 3],
      [72, 4],
    ],
    fact: [100, 88, 76, 64],
    unknown: [56, 48, 44, 40],
    caption: 44,
    text: 42,
    holderSecond: 40,
    small: 40, // capital labels and source lines
    posterSecond: 52,
    posterOffice: [64, 52, 44],
    deadlineCount: { min: 168, max: 330 },
    deadlineCaption: 56,
    deadlineCloses: [64, 56, 50],
    personName: 56,
    paragraph: 44,
    thumb: {
      tile: 120,
      icon: 84,
      title: [
        [104, 3],
        [88, 3],
      ],
      headline: [
        [104, 3],
        [88, 4],
        [72, 5],
      ],
      caption: 72,
      statement: [
        [170, 3],
        [150, 4],
      ],
      office: 80,
      deadlineCount: { min: 264, max: 520 },
      deadlineCaption: 104,
      deadlineCloses: 88,
    },
    // A picture-led tile of the grid: its title, the figure at its foot, every other word, and the
    // initials that stand where a person has no photo.
    // The last step of its title is the size of its other words, the smallest a cell can show.
    gridTile: {
      title: [
        [93, 2],
        [88, 2],
        [79, 3],
        [72, 3],
      ],
      name: [
        [93, 2],
        [79, 2],
      ],
      figure: { min: 96, max: 134 },
      words: 72,
      initials: 238,
    },
    share: { caution: 42, wordmarkCap: 44, link: 40 },
    // A shared thing's card. A title is [size, max lines]; a line under it steps down until it fits.
    shared: {
      poster: [
        [150, 3],
        [124, 3],
        [104, 4],
        [88, 5],
        [72, 6],
      ],
      statement: [
        [208, 3],
        [184, 3],
        [160, 3],
        [140, 4],
        [120, 4],
        [104, 5],
        [88, 5],
      ],
      // The amount of a sum of money: one size from card to card, and less for the longest sums alone.
      amount: [
        [148, 2],
        [136, 2],
        [112, 3],
      ],
      // A thing that is being checked or is gone.
      quietTitle: [
        [160, 4],
        [140, 4],
        [120, 5],
      ],
      head: [
        [72, 1],
        [60, 2],
        [50, 3],
        [44, 4],
      ],
      plate: [56, 50, 46],
      person: [
        [132, 2],
        [108, 3],
        [88, 3],
        [72, 4],
      ],
      figure: { min: 120, max: 264 },
      second: [64, 56, 48],
      lead: [60, 52, 46],
      strong: 50,
      quiet: 44, // the least on a card: a phone 360 wide shows it in the share window at the app's own least
      byline: [56, 48, 44],
      initialsShare: 0.4, // of the round picture's width
      thumbTitle: [
        [150, 3],
        [124, 4],
        [104, 5],
        [88, 6],
        [72, 6],
      ],
      thumbLine: 72,
      squareLine: [112, 101], // the words round the title of a square tile
      squareLeast: 101, // on a phone 360 wide, with three squares in a row, the app's own least
    },
    preview: {
      wordmarkCap: 30,
      title: [
        [64, 3],
        [52, 3],
        [46, 3],
        [42, 3],
        [38, 4],
      ],
      place: 34,
      handle: 30,
      deal: 38,
      link: 28,
      caution: 28,
    },
  },
  art: {
    box: 400, // a drawing is whole, inside the margin
    bigTile: 400, // a title page's issue tile
    filing: 340,
    story: 400,
    thumb: 320,
    bigIcon: 620,
    thumbIcon: 520,
    chairPreview: 400,
  },
  tile: { size: 64, poster: 56 }, // the kicker's issue tile, on paper and in a poster's pill
  // The most code points each catalog string of a canvas may have.
  budget: {
    kicker: 30,
    kickerPoster: 26,
    factLabel: 17,
    factLabelFlag: 16,
    dateLine: 20,
    source: 39,
    sticker: 18,
    aboutWord: 6,
    unknown: 18,
    caption: 40,
    districtLabelLine: 22,
    link: 22,
  },
  district: { posterMax: 450, posterMin: 300, posterOverhang: 0.14, location: 250, thumb: 420 },
} as const;

/** A slide a person makes, in units of a canvas 1080 wide: every number its layout uses. */
export const SLIDE = {
  width: 1080,
  heights: { square: 1080, portrait: 1350 },
  type: 72, // the type size of a box at scale 1, before its face's own factor
  padding: { x: 28.8, y: 14.4 }, // from the words to the edge of the plate
  plateRadius: 26,
} as const;

/** The photo slot of a canvas, in units: a 4:5 rectangle inside the margin. */
export const PHOTO_BOX = { x: 630, y: 86, width: 384, height: 480 } as const;

/** Nothing on a poster is set within this many units of its top right corner: there the glow is stronger than its text limit. */
export const GLOW_CLEAR = Math.ceil(
  CANVAS.glow.radius * (1 - CANVAS.glow.textLimit / CANVAS.glow.peak),
);

/** True when the point (x, y) of a poster keeps clear of the glow in its top right corner. */
export function glowClear(x: number, y: number): boolean {
  return Math.hypot(CANVAS.width - x, y) >= GLOW_CLEAR;
}

/** A number rounded to one decimal place, so the app and the server write the same markup. */
export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** The smallest words on the card of a shared thing, as a share of the card's width. */
export const SHARED_LEAST_WORDS = CANVAS.type.shared.quiet / CANVAS.width;
