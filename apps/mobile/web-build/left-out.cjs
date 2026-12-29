// The modules of our packages that the web build leaves out, by their path under `node_modules/`.
// A package's entry passes on everything it has, and Metro bundles every module an entry names, so
// without this each page's first load carries about 100 KB gzipped that no page runs. The phones'
// builds hold every module as it is. metro.config.cjs reads both lists.
//
// To use something listed here on the web, take its module off the list: until then its names are
// undefined there. scripts/metro-config.test.ts fails when the app imports one of them.

const REANIMATED = 'react-native-reanimated/lib/module';
const ROUTER = 'expo-router/build';
const WEB_ANIMATED = 'react-native-web/dist/vendor/react-native/Animated';

/** Modules that become an empty module. */
const LEFT_OUT = [
  // Entering, exiting and layout animations: the app moves things with the presets of ui/motion.
  `${REANIMATED}/layoutReanimation/index.js`,
  `${REANIMATED}/layoutReanimation/SharedTransition.js`,
  `${REANIMATED}/layoutReanimation/web/domUtils.js`,
  // The gestures of a native stack, and colors between two values.
  `${REANIMATED}/screenTransition/index.js`,
  `${REANIMATED}/interpolateColor.js`,
  `${REANIMATED}/component/FlatList.js`,
  // Motions and readings no screen of ours has: a throw that slows down, a clamped motion, the
  // keyboard's height frame by frame, the phone's sensors and a clock.
  `${REANIMATED}/animation/decay/index.js`,
  `${REANIMATED}/animation/clamp.js`,
  `${REANIMATED}/hook/useAnimatedKeyboard.js`,
  `${REANIMATED}/hook/useAnimatedSensor.js`,
  `${REANIMATED}/hook/useTimestamp.js`,
  `${REANIMATED}/component/PerformanceMonitor.js`,
  // What the native side needs a style's value turned into. The web has its own under common/web.
  `${REANIMATED}/common/style/processors/backgroundImage.js`,
  `${REANIMATED}/common/style/processors/filter.js`,
  `${REANIMATED}/common/style/processors/shadows.js`,
  `${REANIMATED}/common/style/processors/transform.js`,
  `${REANIMATED}/common/style/processors/transformOrigin.js`,
  // The app's lists are FlashList's. These two bring React Native's whole list with them.
  `${WEB_ANIMATED}/components/AnimatedFlatList.js`,
  `${WEB_ANIMATED}/components/AnimatedSectionList.js`,
  // zod's compiler, which writes code the page's policy refuses, and its JSON Schema.
  'zod/v4/core/compile.js',
  'zod/v4/core/json-schema-generator.js',
  'zod/v4/core/json-schema-processors.js',
  'zod/v4/core/to-json-schema.js',
  'zod/v4/classic/from-json-schema.js',
  // Drawings read from a text or an address: ours are components.
  'react-native-svg/lib/module/xml.js',
  'react-native-svg/lib/module/deprecated.js',
  'react-native-svg/lib/module/utils/fetchData.js',
  // The preview of a link and the toolbar of a screen, which iOS alone shows.
  `${ROUTER}/link/preview/HrefPreview.js`,
  `${ROUTER}/layouts/stack-utils/toolbar/index.js`,
  `${ROUTER}/layouts/stack-utils/toolbar/StackToolbar.js`,
  // Every navigator hides the router's header, so its back button is never drawn.
  `${ROUTER}/react-navigation/elements/Header/HeaderBackButton.js`,
];

/** Modules of which something is called as the app starts, each with the small module in its place. */
const REPLACED = {
  [`${REANIMATED}/layoutReanimation/web/index.js`]: 'reanimated-layout.js',
  'react-native-reanimated/scripts/validate-worklets-version.js': 'reanimated-versions.cjs',
  'react-native-svg/lib/module/lib/extract/extractTransform.js': 'svg-transform.js',
  [`${ROUTER}/native-tabs/NativeTabTrigger.js`]: 'router-native-tabs.js',
  [`${ROUTER}/react-navigation/elements/Header/Header.js`]: 'router-header.js',
};

/** Modules that stand aside for one package alone, which reads less of them than the app does. */
const REPLACED_FOR = {
  'react-native-screens': {
    'react-native-web/dist/exports/Animated/index.js': 'screens-animated.cjs',
  },
};

module.exports = { LEFT_OUT, REPLACED, REPLACED_FOR };
