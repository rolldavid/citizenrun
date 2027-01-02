// The modules of our packages that the web build leaves out, by their path under `node_modules/`.
// A package's entry passes on everything it has, and Metro bundles every module an entry names, so
// without this each page's first load carries about 100 KB gzipped that no page runs. The phones'
// builds hold every module as it is. metro.config.cjs reads both lists.
//
// To use something listed here on the web, take its module off the list: until then its names are
// undefined there. scripts/metro-config.test.ts fails when the app imports one of them.

const ROUTER = 'expo-router/build';
const WEB_ANIMATED = 'react-native-web/dist/vendor/react-native/Animated';

/** Modules that become an empty module. */
const LEFT_OUT = [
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
  `${ROUTER}/link/LinkWithPreview.js`,
  `${ROUTER}/link/preview/HrefPreview.js`,
  `${ROUTER}/layouts/stack-utils/toolbar/index.js`,
  `${ROUTER}/layouts/stack-utils/toolbar/StackToolbar.js`,
  // Every navigator hides the router's header, so its back button is never drawn.
  `${ROUTER}/react-navigation/elements/Header/HeaderBackButton.js`,
  // Buttons and badges the router draws in its own header and tab bar alone.
  `${ROUTER}/react-navigation/elements/Badge.js`,
  `${ROUTER}/react-navigation/elements/Button.js`,
  `${ROUTER}/react-navigation/elements/Header/HeaderButton.js`,
  `${ROUTER}/react-navigation/elements/PlatformPressable.js`,
  // The app has no drawer.
  `${ROUTER}/react-navigation/routers/DrawerRouter.js`,
];

/** Modules of which the app reads a part or calls something as it starts, each with the small module in its place. */
const REPLACED = {
  // Moving things: the browser does most of it, and what is left is small (motion.tsx).
  'react-native-reanimated/lib/module/index.js': 'motion.tsx',
  'react-native-worklets/lib/module/index.js': 'motion.tsx',
  'react-native-gesture-handler/lib/module/handlers/gestures/reanimatedWrapper.js':
    'gesture-threads.js',
  'react-native-svg/lib/module/lib/extract/extractTransform.js': 'svg-transform.js',
  [`${ROUTER}/native-tabs/NativeTabTrigger.js`]: 'router-native-tabs.js',
  [`${ROUTER}/react-navigation/elements/Header/Header.js`]: 'router-header.js',
  // The app's tabs draw their own bar.
  [`${ROUTER}/react-navigation/bottom-tabs/views/BottomTabBar.js`]: 'router-tab-bar.js',
  [`${ROUTER}/views/Sitemap.js`]: 'router-sitemap.js',
  // Looks at each style in development only, and brings a reader of CSS values with it.
  'react-native-web/dist/exports/StyleSheet/validate.js': 'style-validate.js',
};

/** Modules that stand aside for one package alone, which reads less of them than the app does. */
const REPLACED_FOR = {
  'react-native-screens': {
    'react-native-web/dist/exports/Animated/index.js': 'screens-animated.cjs',
  },
  '@shopify/flash-list': {
    'react-native-web/dist/exports/Animated/index.js': 'list-animated.cjs',
  },
};

module.exports = { LEFT_OUT, REPLACED, REPLACED_FOR };
