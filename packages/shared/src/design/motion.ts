/** Motion values. Springs are Reanimated springs. Durations are milliseconds. */
export const motion = {
  spring: {
    standard: { damping: 18, stiffness: 220, mass: 1 }, // sheets, the card-to-page transition, the selected pin
    snap: { damping: 26, stiffness: 420, mass: 1 }, // presses returning, chrome, rows, pins rising, the segmented control's cell; replaces "playful"
    stamp: { damping: 44, stiffness: 1000, mass: 1 }, // commitments only: Run, Follow, Bookmark, Like
  },
  /** cubic-bezier control points: fades and short rises. Equal to easing.out. */
  easeOut: [0.2, 0, 0, 1],
  /** cubic-bezier control points. */
  easing: {
    out: [0.2, 0, 0, 1], // fades and short rises
    entrance: [0.2, 0.8, 0.2, 1], // the entrance rise, the press, the ring and meter fills, the dialog's scale
    page: [0.32, 0.4, 0.2, 1], // a page coming over another in the landing's scene
    drift: [0.45, 0, 0.55, 1], // the gradient drift and the glow float, played forward then back
  },
  duration: {
    press: 180,
    rise: 180,
    burst: 240,
    sheet: 240,
    cardToPage: 280,
    gridToPost: 280,
    fade: 120, // also the whole of every animation under reduced motion
    photoFade: 150,
    pinStagger: 30,
    revealStep: 240,
    heartHold: 400,
    flagDip: 600,
    toastHold: 4000,
    celebrate: 2000, // the shapes of the Run celebration, from its middle until they have fallen
    celebrationHold: 2500, // how long the Run celebration stands before it goes by itself
    pulse: 1200,
    mapPulse: 1400,
    levelCrossfade: 300,
    cameraFly: 1200,
    entrance: 600,
    entranceStagger: 60,
    entranceDelay: 80,
    ringFill: 1200,
    ringFillDelay: 400,
    meterFill: 900,
    meterFillDelay: 500,
    drift: 9000,
    glowFloat: 7000,
    glowFloatSlow: 9000,
    // The landing's moving scene. All of a step but its last touch ends within 400.
    scene: {
      move: 320, // the object from one place to the next
      page: 300, // a page coming over another
      leave: 70, // what it showed before
      arrive: 120, // what it shows next
      tint: 90,
      words: 200,
      wordsLeave: 90,
      camera: 70, // the map behind it follows the scroll with this much give
      touch: 280, // the last touch of a step, once
    },
  },
  count: { entranceSteps: 6 }, // the sixth block of an entrance and everything after it arrive together
  scale: {
    press: 0.96,
    pressIcon: 0.9,
    like: 1.15,
    done: 1.06,
    run: 1.08,
    lift: 1.04,
    glowFloat: 1.1,
    celebrate: 0.8,
  },
  distance: {
    entrance: 16,
    riseNumber: 6,
    risePin: 6,
    riseSent: 12,
    riseIncoming: 8,
    burst: 12,
    celebrate: [440, 460, 300], // how far the shapes of a celebration go to a side and up, and then fall
    glowFloat: [-16, 14], // x and y of the coral glow's float; the sky glow floats the other way
  },
  /** The only presets that repeat. */
  loops: ['pulse', 'mapPulse', 'drift', 'glowFloat'],
  /** What reduced motion leaves. */
  reduced: {
    fade: 120,
    loops: false,
    drift: false,
    glowFloat: false,
    entrance: 'fade',
    ringFill: 'none', // drawn at its value at once
    meterFill: 'none',
    pressScale: 1,
  },
} as const;

export type SpringName = keyof (typeof motion)['spring'];
export type EasingName = keyof (typeof motion)['easing'];
export type AnimatedProperty = 'transform' | 'opacity' | 'strokeDashoffset';

/** The presets: every MO- entry that animates. MO-feed-enter and MO-tab-restore animate nothing and have no preset. */
export type MotionId =
  | 'press'
  | 'like'
  | 'follow'
  | 'run'
  | 'celebrate'
  | 'cardToPage'
  | 'gridToPost'
  | 'meters'
  | 'meterFill'
  | 'deadlineRing'
  | 'ringFill'
  | 'loading'
  | 'pullToRefresh'
  | 'sheet'
  | 'cut'
  | 'carousel'
  | 'map'
  | 'districtReveal'
  | 'messages'
  | 'toast'
  | 'entrance'
  | 'drift'
  | 'glowFloat';

export type MotionSpec = {
  animates: readonly AnimatedProperty[]; // transform and opacity, and the ring arc's stroke offset
  spring: SpringName | null; // the spring it lands on, where it has one
  durationMs: number | null; // its timed part; also its length where CSS transitions stand in for the spring
  staggerMs: number | null;
  delayMs: number | null; // the wait before it starts, where it has one
  loops: boolean; // true only when the preset itself repeats: `loading`, `drift`, `glowFloat`
};

export const MOTION_SPECS: Readonly<Record<MotionId, MotionSpec>> = {
  press: {
    animates: ['transform'],
    spring: 'snap',
    durationMs: 180,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  like: {
    animates: ['transform', 'opacity'],
    spring: 'stamp',
    durationMs: 240,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  follow: {
    animates: ['transform', 'opacity'],
    spring: 'stamp',
    durationMs: 120,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  run: {
    animates: ['transform', 'opacity'],
    spring: 'stamp',
    durationMs: 120,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  celebrate: {
    animates: ['transform', 'opacity'],
    spring: 'standard',
    durationMs: 2000,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  cardToPage: {
    animates: ['transform', 'opacity'],
    spring: null,
    durationMs: 280,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  gridToPost: {
    animates: ['transform', 'opacity'],
    spring: null,
    durationMs: 280,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  meters: {
    animates: ['transform', 'opacity'],
    spring: null,
    durationMs: 180,
    staggerMs: 40,
    delayMs: null,
    loops: false,
  },
  meterFill: {
    animates: ['transform'],
    spring: null,
    durationMs: 900,
    staggerMs: null,
    delayMs: 500,
    loops: false,
  },
  deadlineRing: {
    animates: ['opacity'],
    spring: null,
    durationMs: 600,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  ringFill: {
    animates: ['strokeDashoffset'],
    spring: null,
    durationMs: 1200,
    staggerMs: null,
    delayMs: 400,
    loops: false,
  },
  loading: {
    animates: ['opacity'],
    spring: null,
    durationMs: 1200,
    staggerMs: null,
    delayMs: null,
    loops: true,
  },
  pullToRefresh: {
    animates: ['transform', 'opacity'],
    spring: 'stamp',
    durationMs: null,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  sheet: {
    animates: ['transform', 'opacity'],
    spring: 'standard',
    durationMs: 240,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  cut: {
    animates: ['transform', 'opacity'],
    spring: 'snap',
    durationMs: 120,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  carousel: {
    animates: ['transform'],
    spring: null,
    durationMs: null,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  map: {
    animates: ['transform', 'opacity'],
    spring: 'snap',
    durationMs: 300,
    staggerMs: 30,
    delayMs: null,
    loops: false,
  },
  districtReveal: {
    animates: ['transform', 'opacity'],
    spring: 'standard',
    durationMs: 240,
    staggerMs: 240,
    delayMs: null,
    loops: false,
  },
  messages: {
    animates: ['transform', 'opacity'],
    spring: null,
    durationMs: 180,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  toast: {
    animates: ['transform', 'opacity'],
    spring: null,
    durationMs: 120,
    staggerMs: null,
    delayMs: null,
    loops: false,
  },
  entrance: {
    animates: ['transform', 'opacity'],
    spring: null,
    durationMs: 600,
    staggerMs: 60,
    delayMs: 80,
    loops: false,
  },
  drift: {
    animates: ['transform'],
    spring: null,
    durationMs: 9000,
    staggerMs: null,
    delayMs: null,
    loops: true,
  },
  glowFloat: {
    animates: ['transform'],
    spring: null,
    durationMs: 7000,
    staggerMs: null,
    delayMs: null,
    loops: true,
  },
};

/** What every preset becomes when the system asks for reduced motion. */
export const REDUCED_MOTION_SPEC: MotionSpec = {
  animates: ['opacity'],
  spring: null,
  durationMs: 120,
  staggerMs: null,
  delayMs: null,
  loops: false,
};

/** The spec to run: the preset's own, or the 120 ms fade under reduced motion. */
export function resolveMotion(id: MotionId, reducedMotion: boolean): MotionSpec {
  return reducedMotion ? REDUCED_MOTION_SPEC : MOTION_SPECS[id];
}
