// Design tokens: the single source of every visual value.
// Lint rule citizenrun/tokens-only is off in this file. Do not add a value here without changing the contract.

/** The fixed values: ink, cloud and white. */
export const INK = '#111433';
export const CLOUD = '#F6F7FC';
export const WHITE = '#FFFFFF';

export type ThemeName = 'light' | 'dark';

/** Core color tokens. */
const CORE = {
  light: {
    bg: CLOUD, // page ground, bars, rails, map land
    surface: WHITE, // cards, rows, sheets, dialogs, inputs, panels, canvases, incoming message bubbles
    well: '#E4E8F6', // skeleton blocks, letterbox, hover and pressed fills, disabled fills, notices, segmented ground
    track: '#E4E8F6', // the unfilled part of a ring, a meter bar or a progress bar
    text: INK, // primary text, filled icons
    textSecondary: '#565B7A', // context lines, sources, captions, placeholders, idle tabs, disabled labels
    rule: '#747BA0', // the outline of a field and of a selection control, unlit confidence dots
    ruleSoft: '#E0E4F0', // hairlines: secondary button and chip edges, the tab bar's top edge, map roads
    brand: '#2747F5', // primary buttons, selected and done states, the unread badge, the ring's start
    brandHover: '#1E3AD6', // a primary button under a mouse pointer
    onBrand: WHITE, // label and icon on brand
    brandText: '#2747F5', // links, the active tab, the active rail item, section eyebrows, check icons in a list
    accent: '#D92D3A', // Run, the current step of a run plan and its meter, the spot in a drawing; nothing else
    accentHover: '#C42532', // Run under a mouse pointer
    onAccent: WHITE, // the label on Run, the number of the current step
    accentSoft: 'rgba(217,45,58,0.18)', // the halo round the current step
    highlight: '#FF6A5C', // coral: the fill of a flag or a sticker, always under ink words
    onHighlight: INK, // words on coral
    success: '#0B7A4B', // success text and icon; the border of a valid field
    danger: '#AA1466', // error text and icon; invalid field border; the label of a destructive button
    focus: '#7A3FF2', // the focus ring
    inverseBg: INK, // toasts, tooltips, the You tag on the map
    inverseText: '#F2F4FF',
    inverseTextSecondary: '#A9AFD0',
    inverseHover: '#23274D', // an inverse surface under a pointer
    tintBlue: '#E6EBFF', // office tiles, check rows, the solid tag, the active rail item, the progress card's far end
    onTintBlue: '#2747F5',
    tintCoral: '#FFE7E4', // the days-left block, office tiles
    onTintCoral: '#C4242F',
    tintViolet: '#EEE8FF', // office tiles
    onTintViolet: '#5B34D6',
    onHero: WHITE, // text and icons on a gradient surface
    onHeroSecondary: '#E4E8FF', // secondary text on a gradient surface
    heroInk: '#1D2FBF', // words on a white pill or a white button that sits on a gradient
    heroGlass: 'rgba(17,20,51,0.24)', // the disc behind an icon button on a gradient
    ringStart: '#2747F5', // the start of gradient.ring
    ringEnd: '#E24A3E', // the end of gradient.ring: coral deepened to hold 3:1 on the track
    artStart: '#2747F5', // the start of gradient.art, the body of a drawing
    artEnd: '#6B3DF2', // the end of gradient.art
    artTint: '#C9D2FA', // the second surface of every drawing
    placeTint: '#A9B8F7', // the state round a district in a picture of where it is
    posterBg: '#2747F5', // the flat stand-in for the featured gradient where a gradient cannot be drawn
    posterText: WHITE,
    posterTextSecondary: '#E4E8FF',
    scrim: 'rgba(17,20,51,0.48)', // the layer behind sheets and dialogs
    mediaControlBg: 'rgba(17,20,51,0.80)', // page counter and mute control: the only things ever drawn over media
    onMediaControl: WHITE,
    tabBarBg: 'rgba(255,255,255,0.92)', // the tab bar, over blur.tabBar where the platform has a backdrop blur
    mapNoData: WHITE, // fill of a district with no data; always outlined with mapNoDataLine
    mapPark: '#EDEFF9', // parks, from zoom 11
    mapWater: '#E4E8F6', // the sea, lakes and rivers
    mapPlaceLine: '#A3AAC9', // the borders of places and the ring of a number
    mapPlaceLineQuiet: '#CDD2E6', // the same outside the chosen place
  },
  dark: {
    bg: '#0C0F24',
    surface: '#171B38',
    well: '#272C52',
    track: '#1F2447', // one step darker than well, so Run red holds 3:1 on it
    text: '#F2F4FF',
    textSecondary: '#A9AFD0',
    rule: '#737BAB',
    ruleSoft: '#2B3058',
    brand: '#3F5BFF',
    brandHover: '#4A64FF',
    onBrand: WHITE,
    brandText: '#9CACFF',
    accent: '#D92D3A',
    accentHover: '#CB2734',
    onAccent: WHITE,
    accentSoft: 'rgba(217,45,58,0.18)',
    highlight: '#FF6A5C',
    onHighlight: INK,
    success: '#5FD6A2',
    danger: '#F68CBC',
    focus: '#A48BFF',
    inverseBg: '#F2F4FF',
    inverseText: INK,
    inverseTextSecondary: '#565B7A',
    inverseHover: '#E0E4F0',
    tintBlue: '#1E2757',
    onTintBlue: '#9CACFF',
    tintCoral: '#3A1A28',
    onTintCoral: '#FF9A96',
    tintViolet: '#2A2158',
    onTintViolet: '#BDA6FF',
    onHero: WHITE,
    onHeroSecondary: '#E4E8FF',
    heroInk: '#1D2FBF',
    heroGlass: 'rgba(17,20,51,0.24)',
    ringStart: '#6F86FF',
    ringEnd: '#FF6A5C',
    artStart: '#6F86FF',
    artEnd: '#A48BFF',
    artTint: '#343C78',
    placeTint: '#414B94',
    posterBg: '#2747F5', // a poster is the same gradient in both themes
    posterText: WHITE,
    posterTextSecondary: '#E4E8FF',
    scrim: 'rgba(0,0,0,0.60)',
    mediaControlBg: 'rgba(17,20,51,0.80)',
    onMediaControl: WHITE,
    tabBarBg: 'rgba(12,15,36,0.92)',
    mapNoData: '#0C0F24',
    mapPark: '#191D3A',
    mapWater: '#1C2145',
    mapPlaceLine: '#535B8E',
    mapPlaceLineQuiet: '#343B65',
  },
} as const;

export type CoreColorToken = keyof (typeof CORE)['light'];

/** Aliases: one value, a second name for the role. Components use the role name. */
const ALIASES = {
  hoverBg: 'well',
  pressedBg: 'well',
  disabledBg: 'well',
  disabledText: 'textSecondary',
  skeleton: 'well',
  selectedBg: 'brand',
  selectedText: 'onBrand',
  focusRing: 'focus',
  focusRingOnHero: 'onHero',
  noticeBg: 'well',
  noticeText: 'text',
  linkText: 'brandText',
  posterRule: 'posterText',
  mapLand: 'bg',
  mapMask: 'bg',
  mapRoad: 'ruleSoft',
  mapNoDataLine: 'textSecondary',
  mapLabel: 'text',
  mapLabelSecondary: 'textSecondary',
  mapLabelHalo: 'bg',
  mapDistrictLine: 'bg',
  mapLevelLine: 'text',
  mapSelection: 'text',
  mapChosen: 'tintBlue',
  mapChosenLine: 'brandText',
  mapLineCasing: 'bg',
  mapYou: 'text',
  pinBg: 'text',
  pinGlyph: 'bg',
  pinKeyline: 'bg',
  bubbleBg: 'surface',
  bubbleText: 'text',
  bubbleTextQuiet: 'textSecondary',
  bubbleKeyline: 'mapPlaceLine',
  bubbleKeylineQuiet: 'mapPlaceLineQuiet',
  bubbleOpenBg: 'brand',
  bubbleOpenText: 'onBrand',
  mapPulse: 'text',
} as const satisfies Record<string, CoreColorToken>;

export type AliasColorToken = keyof typeof ALIASES;
export type ColorToken = CoreColorToken | AliasColorToken;
export type ThemeColors = Readonly<Record<ColorToken, string>>;

function resolveTheme(name: ThemeName): ThemeColors {
  const core = CORE[name];
  const out: Record<string, string> = { ...core };
  for (const [alias, target] of Object.entries(ALIASES)) out[alias] = core[target];
  return out as ThemeColors; // every key of ColorToken was written by the two loops above
}

/** Every color token, resolved, for each theme. */
export const color: Readonly<Record<ThemeName, ThemeColors>> = {
  light: resolveTheme('light'),
  dark: resolveTheme('dark'),
};

/** The alias table, for the generated CSS and the token test. */
export const colorAliases: Readonly<Record<AliasColorToken, CoreColorToken>> = ALIASES;

/** Colors that do not change with the theme and belong to no theme key. */
export const fixed = {
  ink: INK,
  cloud: CLOUD,
  white: WHITE,
  cobalt: '#2747F5',
  violet: '#6B3DF2',
  coral: '#FF6A5C',
  runRed: '#D92D3A',
  doubleTapHeartFill: WHITE, // the heart stamped on media by a double tap
  doubleTapHeartKeyline: INK,
  cropFrame: WHITE, // the 1 px crop frame in the cropper
  studioLine: WHITE, // the selection frame, the guides and the handles on a slide being made
  studioLineKey: INK, // the keyline beside every studio line and round every handle
  notificationTint: '#3F5BFF', // the Android notification icon tint
  emailBg: WHITE, // the ground of an email: ink on white (D-525)
  appIconField: ['#1E44F0', '#6B3DF2', '#2A49F3'], // the stops of gradient.hero, at 0, 0.5 and 1, with no glow
  appIconMark: WHITE, // the mark on the app icon's field
  appIconTintedField: ['#313131', '#141414'], // the gray ground of the icon iOS tints, top to bottom; iOS reads that icon's brightness alone
  deviceCalendar: '#2747F5', // the app-owned calendar on Android (PM-calendar); equals color.light.brand
} as const;

/** One stop of a linear gradient: a color and its offset from 0 to 1. */
export type GradientStop = readonly [color: string, offset: number];
export type LinearGradientToken = {
  kind: 'linear';
  angle: number; // degrees, CSS convention
  stops: readonly GradientStop[];
  size: number; // painted at this multiple of its box, so it can drift; 1 is the box
};
export type RadialGlowToken = {
  kind: 'radial';
  color: string;
  peak: number; // alpha at the centre
  fadeAt: number; // share of the radius where the alpha reaches 0
  box: { widthShare: number; height: number; offsetY: number }; // under a button: share of its width, height and drop below its lower edge
};
export type GradientName =
  'hero' | 'featured' | 'avatar' | 'mark' | 'ring' | 'art' | 'progressCard' | 'meter' | 'wash';
export type ThemeGradients = Readonly<
  Record<GradientName, LinearGradientToken> & { runGlow: RadialGlowToken }
>;

const HERO_STOPS = [
  ['#1E44F0', 0],
  ['#6B3DF2', 0.5],
  ['#2A49F3', 1],
] as const;
const RUN_GLOW = {
  kind: 'radial',
  color: '#D92D3A',
  peak: 0.6,
  fadeAt: 1,
  box: { widthShare: 0.86, height: 26, offsetY: 14 },
} as const;

/** Gradients, per theme. Stops named for a theme token (ringStart, artStart, surface) are written as that theme's value. */
export const gradient: Readonly<Record<ThemeName, ThemeGradients>> = {
  light: {
    hero: { kind: 'linear', angle: 120, stops: HERO_STOPS, size: 2.2 }, // the top of sign-up and the office page
    featured: { kind: 'linear', angle: 120, stops: HERO_STOPS, size: 2.2 }, // the featured card; the ground of a poster canvas
    avatar: {
      kind: 'linear',
      angle: 135,
      stops: [
        ['#2747F5', 0],
        ['#7A3FF2', 1],
      ],
      size: 1,
    }, // an avatar with no photo
    mark: {
      kind: 'linear',
      angle: 135,
      stops: [
        ['#2747F5', 0],
        ['#7A3FF2', 1],
      ],
      size: 1,
    }, // the logo's mark on the page
    ring: {
      kind: 'linear',
      angle: 135,
      stops: [
        ['#2747F5', 0],
        ['#E24A3E', 1],
      ],
      size: 1,
    }, // ring strokes, the amount bar
    art: {
      kind: 'linear',
      angle: 135,
      stops: [
        ['#2747F5', 0],
        ['#6B3DF2', 1],
      ],
      size: 1,
    }, // the body of a drawing
    progressCard: {
      kind: 'linear',
      angle: 135,
      stops: [
        ['#FFFFFF', 0.4],
        ['#E6EBFF', 1],
      ],
      size: 1,
    }, // the card behind a ring
    meter: {
      kind: 'linear',
      angle: 90,
      stops: [
        ['#2747F5', 0],
        ['#6B3DF2', 1],
      ],
      size: 1,
    }, // the fill of a meter bar
    wash: {
      kind: 'linear',
      angle: 120,
      stops: [
        ['#E6EBFF', 0],
        ['#EEE8FF', 1],
      ],
      size: 1,
    }, // a figure tile
    runGlow: RUN_GLOW, // the red light under Run on the phones, where a colored shadow cannot be relied on
  },
  dark: {
    hero: { kind: 'linear', angle: 120, stops: HERO_STOPS, size: 2.2 },
    featured: { kind: 'linear', angle: 120, stops: HERO_STOPS, size: 2.2 },
    avatar: {
      kind: 'linear',
      angle: 135,
      stops: [
        ['#2747F5', 0],
        ['#7A3FF2', 1],
      ],
      size: 1,
    },
    mark: {
      kind: 'linear',
      angle: 135,
      stops: [
        ['#6F86FF', 0],
        ['#A48BFF', 1],
      ],
      size: 1,
    },
    ring: {
      kind: 'linear',
      angle: 135,
      stops: [
        ['#6F86FF', 0],
        ['#FF6A5C', 1],
      ],
      size: 1,
    },
    art: {
      kind: 'linear',
      angle: 135,
      stops: [
        ['#6F86FF', 0],
        ['#A48BFF', 1],
      ],
      size: 1,
    },
    progressCard: {
      kind: 'linear',
      angle: 135,
      stops: [
        ['#171B38', 0.4],
        ['#1E2757', 1],
      ],
      size: 1,
    },
    meter: {
      kind: 'linear',
      angle: 90,
      stops: [
        ['#6F86FF', 0],
        ['#A48BFF', 1],
      ],
      size: 1,
    },
    wash: {
      kind: 'linear',
      angle: 120,
      stops: [
        ['#1E2757', 0],
        ['#2A2158', 1],
      ],
      size: 1,
    },
    runGlow: RUN_GLOW,
  },
};

export type GlowToken = {
  color: string;
  peak: number; // alpha at the centre
  fadeAt: number; // share of the radius where the alpha reaches 0
  corner: 'top-right' | 'bottom-left';
  centre: readonly [x: number, y: number]; // offset of the centre from that corner, as shares of the box's width
  radius: number; // share of the box's width (of the canvas width for canvasCoral)
  textLimit: number; // text keeps out of the part whose alpha is above this
};

/** Glows on gradient surfaces. The same in both themes. */
export const glow: Readonly<Record<'coral' | 'sky' | 'canvasCoral', GlowToken>> = {
  coral: {
    color: '#FF6A5C',
    peak: 0.9,
    fadeAt: 0.68,
    corner: 'top-right',
    centre: [0.1, 0.1],
    radius: 0.36,
    textLimit: 0.4,
  },
  sky: {
    color: '#6ED7FF',
    peak: 0.45,
    fadeAt: 0.7,
    corner: 'bottom-left',
    centre: [0.05, -0.05],
    radius: 0.28,
    textLimit: 0.2,
  },
  canvasCoral: {
    color: '#FF6A5C',
    peak: 0.9,
    fadeAt: 1,
    corner: 'top-right',
    centre: [0, 0],
    radius: 320 / 1080,
    textLimit: 0.4,
  },
};

/** One shadow layer: x, y, blur, spread (points) and color. */
export type ShadowLayer = readonly [
  x: number,
  y: number,
  blur: number,
  spread: number,
  color: string,
];
export type ShadowName = 'none' | 'row' | 'card' | 'overlay' | 'brand' | 'run' | 'featured';

/** Shadows, per theme. brand, run and featured belong to one component each. */
export const shadow: Readonly<
  Record<ThemeName, Readonly<Record<ShadowName, readonly ShadowLayer[]>>>
> = {
  light: {
    none: [],
    row: [
      [0, 1, 2, 0, 'rgba(17,20,51,0.05)'],
      [0, 10, 22, -16, 'rgba(17,20,51,0.30)'],
    ], // floating rows, chips, secondary buttons
    card: [
      [0, 1, 2, 0, 'rgba(17,20,51,0.05)'],
      [0, 14, 30, -14, 'rgba(39,71,245,0.28)'],
    ], // fact tiles, the progress card, panels, feed cards
    overlay: [
      [0, 2, 6, 0, 'rgba(17,20,51,0.08)'],
      [0, 24, 48, -16, 'rgba(17,20,51,0.35)'],
    ], // sheets, dialogs, popovers, menus, toasts
    brand: [[0, 12, 24, -12, 'rgba(39,71,245,0.80)']], // under a primary button, a selected chip, the Post block
    run: [[0, 14, 26, -12, 'rgba(217,45,58,0.60)']], // under the Run button
    featured: [[0, 20, 36, -20, 'rgba(39,71,245,0.75)']], // under the featured card
  },
  dark: {
    none: [],
    row: [[0, 10, 22, -16, 'rgba(0,0,0,0.80)']],
    card: [[0, 14, 30, -14, 'rgba(0,0,0,0.70)']],
    overlay: [[0, 24, 48, -16, 'rgba(0,0,0,0.85)']],
    brand: [[0, 12, 24, -12, 'rgba(63,91,255,0.70)']],
    run: [[0, 14, 26, -12, 'rgba(217,45,58,0.60)']],
    featured: [[0, 20, 36, -20, 'rgba(39,71,245,0.75)']],
  },
};

/** The four elevation steps; each names a shadow. On Android the platform elevation stands in for them. */
export const elevation = {
  flat: 'none',
  raised: 'row', // rows and chips
  card: 'card', // cards and fact tiles
  overlay: 'overlay', // sheets, dialogs, popovers and toasts
} as const satisfies Record<string, ShadowName>;
export type ElevationStep = keyof typeof elevation;

/** Backdrop blur radii. The tab bar's is the only blur in the frame, and the tab bar reads without it. */
export const blur = {
  tabBar: 12,
} as const;

/** Named opacities. Outside these and the gradient, glow and shadow tokens, nothing is drawn at partial opacity. */
export const opacity = {
  mapTint: 0.18, // the fill of the one district on a page's map
  mapDim: 0.4, // districts other than the selected one
  skeletonLow: 0.55, // the low point of the loading pulse
  pulseLow: 0.25, // the low point of the map deadline pulse
  scrimLight: 0.48, // inside color.light.scrim
  scrimDark: 0.6, // inside color.dark.scrim
  mediaControl: 0.8, // inside mediaControlBg
  tabBar: 0.92, // inside tabBarBg
  heroGlass: 0.24, // inside heroGlass
  accentSoft: 0.18, // inside accentSoft
  studioGrid: 0.7, // the lines at each third of a photo that is being placed
  studioPlaceholder: 0.6, // the words that stand in an empty text box
  studioSheer: 0.35, // the ground of the sign for a sheer plate
  studioDrop: 0.82, // the page under a file that is held over the post studio
} as const;

export const radius = {
  none: 0, // photos and video inside a card, the canvas inside a phone card, bars, rails, the map panel's inner map
  small: 8, // office tiles at 36 and under, issue tiles in chips, the checkbox, skeleton blocks, the media counter, menu rows, tooltips
  swatch: 12, // a background swatch of the post studio
  tile: 14, // office tiles at 48, the Post block in the tab bar, issue tiles at 28 and over, swatches, the days-left block
  control: 16, // buttons, inputs, chips, the segmented control, toasts, notices, rail items, the address suggestion list
  row: 20, // floating list rows, row cards in messages, message bubbles, the nudge
  card: 28, // cards, fact tiles, the progress card, the featured card, panels, dialogs, a sheet's top corners
  hero: 36, // the lower corners of a hero
  full: 9999, // avatars, pins, count bubbles, unread badges, the radio, the switch, pills, tags, flags, small buttons and chips, bars
} as const;

/** Rule and outline widths, in points. */
export const rule = {
  hairline: 1, // ruleSoft hairlines, the tab bar's top edge, a secondary button's or chip's edge
  control: 1.5, // rule around a field, a checkbox, a radio and the switch track; an issue tile's keyline on hoverBg
  tab: 2, // the underline of the active tab
  focus: 3, // the focus ring
  focusGap: 2, // the gap between a control and its focus ring
  active: 4, // the height of a sheet grabber
  panel: 2, // the rule down the left edge of a meter's inputs panel
  fieldState: 2, // the border of an invalid or a valid field
  heartKeyline: 3, // the keyline of the double-tap heart
  underline: 1, // a link or an opening figure in running text
  underlineHover: 2, // the same under a pointer or keyboard focus
} as const;

/** The 4-point grid, a 2-point step, and the one gap between the dots of a confidence mark. */
export const space = {
  pip: 2,
  dotGap: 3,
  x1: 4,
  x2: 8,
  x3: 12,
  x4: 16,
  x6: 24,
  x8: 32,
  x12: 48,
  feedGap: 12, // the band of bg between feed items
  cardPadding: 20, // inside a fact tile, a panel, the progress card and the featured card
  rowPadding: 12, // inside a floating list row
  tagPadding: [4, 10] as const, // a tag or pill: above and below, at the sides
  issueGridGap: [8, 8] as const, // the sign-up issue grid: between columns, between rows
} as const;

export const gutter = {
  regular: 24, // phones 380 points wide or more, and every wider layout outside the feed column
  narrow: 16, // under 380 points
  narrowBelow: 380,
  feedColumnWide: 0, // inside the feed column at medium and expanded
} as const;

/** Fixed sizes, in points. A height here is a minimum: text scaling may grow it. */
export const size = {
  target: 44,
  appBar: 48,
  tabBar: 56, // plus the bottom safe-area inset
  visitorBar: 52, // plus the top safe-area inset
  getAppBar: 44,
  cardHeaderMin: 52,
  actionRow: 60,
  listRowMin: 56,
  listRowCompact: 44, // menu rows, address suggestions, table rows, tagged-office rows
  button: 44,
  buttonLarge: 52, // form actions, sticky footers, the office page's Run
  buttonSmall: 36,
  input: 52,
  chip: 44,
  chipSmall: 32,
  segmented: 36,
  railItem: 44,
  avatar: {
    xs: 28,
    sm: 36,
    md: 48,
    lg: 56,
    xl: 80,
    // The two page avatars: compact under breakpoints.medium, wide from there up.
    profile: { compact: 86, wide: 150 },
    candidate: { compact: 72, wide: 112 },
  },
  avatarStackOverlap: 12,
  officeTile: { sm: 28, md: 36, lg: 48 },
  officeGlyph: { sm: 17, md: 22, lg: 29 }, // 60% of the tile, rounded
  issueTile: 28,
  levelMark: { row: 20, heading: 28 }, // the tint tile of a level mark in a row and in a group heading
  levelGlyph: { row: 14, heading: 20 },
  icon: { small: 16, medium: 20, standard: 24 },
  iconStroke: 1.8, // interface icons: round caps and joins
  postTabBlock: { width: 44, height: 36 }, // the Post item in the tab bar
  badge: 16, // an unread count on an icon's corner
  badgeRow: 20, // an unread count at the right end of an expanded rail row
  unreadDot: 8,
  wordmarkCap: { appBar: 17, rail: 20, splash: 20, minimum: 14 },
  sheetGrabber: { width: 36, height: 4 },
  switchTrack: { width: 44, height: 26 },
  switchThumb: 17,
  checkbox: 20,
  radio: 20,
  radioDot: 10,
  codeBox: { width: 48, height: 56 },
  meter: { feed: 8, page: 10 }, // a meter bar's height under a feed card and on a page
  confidenceDot: 6, // a dot of the confidence badge
  progress: 8, // the height of a step bar and an amount bar
  timelineNode: 12,
  stepDot: 28, // a run-plan checklist step disc
  stepHalo: 5, // the accentSoft halo round the current step
  listMarker: 6, // the round brand marker of a list on a long-form page
  pullIndicator: 24,
  pullThreshold: 64,
  pullMax: 96,
  doubleTapHeart: 96,
  mediaControl: 36, // the mute button
  playControl: 56, // the play block when autoplay is off
  mediaControlInset: 12,
  deadlineRingMin: 96,
  ring: {
    strokeShare: 0.097, // a ring's stroke as a share of its diameter
    feature: 124, // the feature size
  },
  heroOverlap: 22, // how far tiles ride up over a hero's lower edge
  confidencePips: 3,
  burstShape: 4, // each of the four shapes that leave a like
  celebrationShape: 14, // the side of a shape that leaves the Run celebration
  repostBlock: 28, // the brand block behind the repost icon when reposted
  bubbleMaxShare: 0.78, // a message bubble's widest share of the thread
  shareCardMaxShare: 0.86, // a shared-item card's widest share of the thread
  attachmentPreview: 56,
  dayColumn: 48, // the day-count column of a ledger or calendar row
  gridGap: 3, // between the square cells of a profile's grid
  canvasMinCell: 179, // a grid cell narrower than this never holds a canvas
  swipeAction: 88,
  heldBlur: 40, // blur radius of a held image on the admin item pages (C-HeldMedia); the only blur besides blur.tabBar
  drawingEmpty: 200, // the empty chair
  mapCard: 180, // the height of the map in a page's district card on a phone
  mapCardWide: 220, // the same from medium up
  placePicture: { inset: 64, still: { width: 272, height: 152 } }, // where a place is in its state: in a map's corner, and in the map's stead
  heroPlate: { base: 104, wide: 120 }, // the drawing's plate on a page's hero; wide at expanded
  personPhoto: 240, // the widest a whole photo is drawn on a person's page
  qrCode: 160,
  authButtonMax: 400, // the widest a sign-in provider button is drawn
  // layout widths
  rail: 220,
  railIcon: 72,
  feedColumn: 600,
  feedColumnWide: 630, // the feed column at expanded, where the window has the room
  feedCardMin: 500, // the right column leaves before a feed card is narrower than this
  rightColumn: 320,
  columnGap: 48,
  profileColumn: 935,
  officeContent: 640,
  actionCard: 320,
  // Explore's results column, by how many tiles stand in a row (windowFrom).
  exploreResults: { two: 488, three: 664, four: 880 },
  // Explore's search field in its control row, and the map over the grid at medium.
  explore: { fieldMin: 200, fieldMax: 320, mapHeight: 400 },
  filterPanel: 360, // the Filters popover
  topicsPanel: 744, // every topic of Explore in two columns, each name on one line
  mapPanel: 360, // the place panel over the side of the wide map
  messagesList: 360,
  threadMax: 720, // a thread's column inside the messages pane
  longForm: 640,
  pageBlock: 1008, // officeContent, columnGap and actionCard side by side
  settingsList: 320,
  settingsPane: 560,
  messagesListMedium: 300, // the list of conversations beside a thread at medium
  settingsListMedium: 260, // the settings list beside its pane at medium
  besideMin: 320, // the least width of a pane beside a list; with less the two are screens of their own
  authPanel: 420, // the block of a screen that says one thing, and a block's glow at its widest
  authPanelWide: 560, // the reveal, less the room at its sides
  landingMax: { base: 1120, wide: 1240 }, // the landing's content; wide from windowFrom.four
  // The landing's own measures: compact, medium and expanded where a value changes with the window.
  landing: {
    header: { compact: 60, wide: 76 },
    side: { compact: 20, medium: 32, expanded: 48 }, // the room at each side of its content
    ride: { compact: 180, medium: 56, expanded: 72 }, // how far the office card hangs below the hero
    text: 560, // the hero's words at most
    words: { compact: 560, medium: 640, expanded: 860 }, // the headline's own room
    field: 440, // the ZIP field at most
    fieldHeight: 60,
    card: {
      min: 300,
      max: 440,
      besideCanvas: 232, // the window's height less this holds the canvas
      // The canvas loses its empty room in at most this many steps, each in units of its 1080.
      closeStep: 22,
      closeMost: 5,
    },
    fiveFrom: 1200, // the window from which the row holds five tiles; four under it
    people: 400, // the words and the people beside the pictures
    tile: { compact: 180, medium: 200 }, // a tile of the row that scrolls sideways
    // The moving scene of the landing.
    scene: {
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
    },
  },
  dialogMax: 480,
  emptyLine: 384, // the line under the title of an empty state
  bioLine: 544, // the widest a profile's bio runs
  signUpDialog: 440,
  popoverMin: 200,
  accountMenu: 288, // a setting's name and its value on one line
  qrPopover: 240,
  toastMax: 480,
  tooltipMax: 240,
  // the post studio
  studioMaxHeight: 880, // the tallest a dialog of the size 'media' is
  studioMediumMax: 648, // its width in the medium shell
  studioHeader: 56, // the row of the back button, the title and the action
  studioDock: 200, // the tools under the canvas at medium
  studioDockDetails: 384, // the caption and the tags under the preview at medium
  studioDockCompact: 188, // the least room kept under the canvas at compact
  studioPreview: 96, // the slide beside the caption at compact
  studioStickers: 384, // the panel of the stickers from the medium shell up
  studioStartCard: 420, // the least height of the start card in a stacked dialog
  studioStartLeast: 248, // and on a phone
  captionField: 120, // the least height of a caption that takes what its pane has to spare
  studioHandle: 14, // a drawn corner handle; its target is `target`
  studioTurnHandle: 24, // the drawn turn handle
  studioTurnStem: 32, // from the frame to the turn handle
  studioSideHandle: { width: 8, height: 22 },
  studioFrameGap: 5, // between a text box and its selection frame
  studioFrameRadius: 6,
  studioFrameLine: 1.5,
  studioBin: 52, // the bin under a dragged text box
  swatch: 36, // a background swatch
  colorDot: 30, // a text color; its target is `target` high and `colorTarget` wide at least
  colorTarget: 39,
  stripThumb: { pane: 56, dock: 44 }, // a slide's thumbnail; its height follows the post's shape
  fontTile: 72, // a font's tile in the pane
  slider: { track: 4, thumb: 20 },
  pageDot: { rest: 6, current: 8, row: 24 }, // the dots under a carousel
  gridBadge: 28, // the mark of several slides or a video on a grid cell
  // map marks
  pin: { large: 36, medium: 28, small: 20 },
  pinGlyphShare: 0.6,
  pinGlyphFrom: 28,
  countBubble: 24,
  pinHitRadius: 22,
} as const;

export const breakpoints = {
  medium: 600, // compact is under this (bottom tab bar)
  expanded: 1024, // medium is 600 to 1023 (icon rail); expanded is this and up (labeled rail and right column)
} as const;

/** Window widths past `expanded` where a grid takes one more tile a row. The shell does not change at them. */
export const windowFrom = {
  three: 1584, // the map beside three tiles is 700 wide: the whole country at its first zoom
  four: 1800,
} as const;

/** Stacking order: paint order only. Shadows are the elevation steps above. */
export const z = {
  base: 0,
  sticky: 10, // app bars, sticky footers, the tab bar, the rail
  bar: 20, // the GetAppBar
  scrim: 30,
  overlay: 40, // sheets and dialogs
  popover: 50, // popovers, menus, tooltips, address suggestions
  toast: 60,
  transition: 70, // the card-to-page overlay
} as const;

/** Text scaling limits. */
export const textScale = {
  maxLargeRoles: 1.3, // display, title and the capped numeral roles stop growing here
  tightFrom: 1.15, // with a width under gutter.narrowBelow, the four "tight" changes apply from this font scale
} as const;

/** Gesture timings that are not animations. */
export const gesture = {
  doubleTapMs: 350,
  tooltipHoverDelayMs: 500,
  longPressMs: 500,
} as const;

/**
 * Dimensions of the map's own marks, in pixels on the map. They live here because every visual
 * number is a token.
 */
export const mapStyle = {
  // Width divided by height for a district preview.
  districtMapAspect: 2,
  districtLine: 1.5,
  levelLine: 1.5,
  faintLine: 1,
  hoverLine: 2,
  hoverCasing: 4.5,
  selectionLine: 3,
  selectionCasing: 7,
  // The edge of the place chosen on the map of Explore.
  chosenLine: 2.5,
  chosenCasing: 5,
  roadMinor: 1.2,
  roadHighway: 2.4,
  roadMinorFromZoom: 11,
  roadHighwayFromZoom: 7,
  parkFromZoom: 11,
  waterwayAtZoom8: 1,
  waterwayAtZoom14: 3,
  pinKeyline: 1.5,
  bubbleKeyline: 1,
  ringLine: 1.5,
  ringCasing: 4.5,
  ringGap: 4,
  bubbleRadius: 12,
  bubbleRadius3: 14,
  bubbleRadius4: 17,
  selectedPinLarge: 44,
  labelSize: 12,
  labelHalo: 2, // a quarter of labelSize is the widest the map library draws, and there it fills a letter's whole box
  labelMaxWidthEms: 8,
  labelPadding: 4, // the clear space a name keeps from the next one
  labelSlideEms: 2.4, // how far from its point a name stands to clear the largest pin on that point
  collisionPadding: 8,
  controlInset: 12,
  // How wide the web's credit is drawn: the whole line, and the short one of a narrow map.
  creditFull: 352,
  creditShort: 88,
  // A number and a name keep this much of the map's edge and of the sheet's clear, looked at every so often.
  edgeRoom: 16,
  edgeStep: 32,
  noticeMaxWidth: 280,
  // A level's line stands on a casing this much wider than itself.
  levelCasingExtra: 2.5,
  // Local lines are solid at this width under the zoom where their dots can be read.
  localLineFar: 1,
  localDotsFromZoom: 11,
  // The borders the map draws with every level shown: the larger the place, the wider its line.
  placeLine: { state: 1.25, county: 0.75, local: 0.5 },
  precinctLine: 1,
  precinctDash: 2,
  precinctGap: 2,
  // The clear space a state's number keeps round its disc, on every side.
  numberGap: 2,
  // A state's name under its number: how far below the number's middle, and how far the number rises for it.
  nameUnderNumber: 25,
  numberRise: 10,
  numberMaxWidthEms: 24,
  labelStateSize: 13,
  labelStateTracking: 0.08,
  stateLettersSize: 11, // the postal letters of a state, where the whole country is in view
  labelSelectedSize: 14,
  // From this map width the words of the level control stand beside their glyphs; under it, below them.
  levelWordsFrom: 560,
  // From this map width the bar of controls says its words; under it they are icons.
  controlWordsFrom: 480,
  panelTop: 64,
} as const;

/** The eleven glyph families of the office drawings. */
export type OfficeFamily =
  | 'seats'
  | 'bench'
  | 'desk'
  | 'records'
  | 'money'
  | 'law'
  | 'school'
  | 'waterAndLand'
  | 'power'
  | 'service'
  | 'party';

/** The tint an office tile takes, by the family of its drawing. An office with no drawing takes tintBlue. */
export const OFFICE_FAMILY_TINT = {
  seats: 'tintBlue',
  bench: 'tintBlue',
  desk: 'tintBlue',
  records: 'tintBlue',
  money: 'tintViolet',
  law: 'tintBlue',
  school: 'tintBlue', // never coral: red says Run (D-909)
  waterAndLand: 'tintViolet',
  power: 'tintViolet',
  service: 'tintBlue',
  party: 'tintBlue',
} as const satisfies Record<OfficeFamily, 'tintBlue' | 'tintCoral' | 'tintViolet'>;

/** The family of each office illustration id. */
export const OFFICE_ILLUSTRATION_FAMILY: Readonly<Record<string, OfficeFamily>> = {
  'city-council': 'seats',
  congress: 'seats',
  legislature: 'seats',
  'county-commission': 'seats',
  'township-board': 'seats',
  'trial-judge': 'bench',
  'state-appellate-judge': 'bench',
  governor: 'desk',
  'county-executive': 'desk',
  mayor: 'desk',
  'statewide-executive-other': 'desk',
  'attorney-general': 'records',
  'district-attorney': 'records',
  'secretary-of-state': 'records',
  'county-clerk': 'records',
  'city-officer': 'records',
  'county-row-other': 'records',
  'insurance-commissioner': 'records',
  'labor-commissioner': 'records',
  'county-treasurer': 'money',
  'state-treasurer': 'money',
  'county-assessor': 'money',
  'board-of-review': 'money',
  'pension-board': 'money',
  sheriff: 'law',
  'school-board': 'school',
  'state-education-board': 'school',
  'community-college-board': 'school',
  'water-district-board': 'waterAndLand',
  'soil-water-conservation-board': 'waterAndLand',
  'utility-commission': 'power',
  'public-power-board': 'power',
  'coop-board': 'power',
  'oil-gas-land-commission': 'power',
  'hospital-district-board': 'service',
  'transit-board': 'service',
  'fire-district-board': 'service',
  'special-district-other': 'service',
  'party-committee': 'party',
};
