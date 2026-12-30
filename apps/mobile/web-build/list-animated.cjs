const { Animated, createAnimatedComponent } = require('./router-animated.js');
const { default: ScrollView } = require('react-native-web/dist/exports/ScrollView');

// The list package reads React Native's `Animated` for headers that stick and for the scroll view it
// draws a list in. No list of the app has such a header (scripts/metro-config.test.ts), so what is
// left is the scroll view itself.
module.exports = {
  ...Animated,
  ScrollView: createAnimatedComponent(ScrollView),
  /** Only a list with a header that sticks asks for it: the header then stays, and scrolling is told. */
  event: (_mapping, options) => options?.listener,
};
