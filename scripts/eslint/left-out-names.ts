/**
 * What a package exports from the modules the web build leaves out (`LEFT_OUT` and `REPLACED` in
 * apps/mobile/web-build/left-out.cjs). Each is undefined or does nothing on the web, so no code of
 * the app imports one. scripts/metro-config.test.ts fails when a list here is not that of the
 * installed package.
 */
export const LEFT_OUT_NAMES = {
  'react-native-svg': [
    'LocalSvg',
    'SvgAst',
    'SvgCss',
    'SvgCssUri',
    'SvgFromUri',
    'SvgFromXml',
    'SvgUri',
    'SvgWithCss',
    'SvgWithCssUri',
    'SvgXml',
    'WithLocalSvg',
    'camelCase',
    'fetchText',
    'inlineStyles',
    'loadLocalRawResource',
    'parse',
  ],
} as const satisfies Record<string, readonly string[]>;

/**
 * What the app may import of the packages the web build runs its own motion in place of
 * (apps/mobile/web-build/motion.tsx): the names that module has, and types. scripts/metro-config.test.ts
 * fails when the module lacks one of the values.
 */
export const WEB_MOTION = {
  'react-native-reanimated': {
    values: [
      'default',
      'Easing',
      'ReduceMotion',
      'cancelAnimation',
      'cubicBezier',
      'makeMutable',
      'useAnimatedProps',
      'useAnimatedRef',
      'useAnimatedScrollHandler',
      'useAnimatedStyle',
      'useReducedMotion',
      'useScrollOffset',
      'useSharedValue',
      'withDelay',
      'withRepeat',
      'withSequence',
      'withSpring',
      'withTiming',
    ],
    types: ['SharedValue'],
  },
  'react-native-worklets': {
    values: ['isWorkletFunction', 'scheduleOnRN', 'scheduleOnUI'],
    types: [],
  },
} as const satisfies Record<string, { values: readonly string[]; types: readonly string[] }>;
