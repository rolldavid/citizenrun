import { createElement } from 'react';
import Pressable from 'react-native-web/dist/exports/Pressable';
import Text from 'react-native-web/dist/exports/Text';
import View from 'react-native-web/dist/exports/View';

// `Animated` as the router and react-native-screens read it on the web. No navigator of the app
// animates a tab, so nothing here moves: a value takes its new number at once and an animation is
// over as it starts, as one of no duration is. The whole of it is about 15 KB gzipped of every
// page's first load. The app's own motion is Reanimated's, and what the list package reads is in
// list-animated.cjs.
// scripts/metro-config.test.ts checks that this holds what the two packages read.

class Value {
  constructor(value) {
    this.value = value;
  }

  setValue(value) {
    this.value = value;
  }

  /** What the number is drawn as. No interpolation is drawn here: it stays the value itself. */
  interpolate() {
    return this;
  }

  __getValue() {
    return this.value;
  }

  toJSON() {
    return this.value;
  }

  stopAnimation(callback) {
    callback?.(this.value);
  }

  addListener() {
    return '';
  }

  removeListener() {}
}

/** An animation that has reached its end when it starts. */
function atOnce(value, { toValue }) {
  return {
    start(callback) {
      value.setValue(toValue);
      callback?.({ finished: true });
    },
    stop() {},
  };
}

function parallel(animations) {
  return {
    start(callback) {
      for (const animation of animations) animation.start();
      callback?.({ finished: true });
    },
    stop() {},
  };
}

/** A style with each Value in it as the number it stands at. */
function plain(style) {
  if (Array.isArray(style)) return style.map(plain);
  if (style instanceof Value) return style.value;
  if (typeof style !== 'object' || style === null) return style;
  return Object.fromEntries(Object.entries(style).map(([name, value]) => [name, plain(value)]));
}

/** The component itself, given a style without Values. */
export function createAnimatedComponent(Component) {
  return function Drawn({ style, ...props }) {
    return createElement(Component, { ...props, style: plain(style) });
  };
}

export const Animated = {
  Value,
  timing: atOnce,
  spring: atOnce,
  parallel,
  createAnimatedComponent,
  Pressable: createAnimatedComponent(Pressable),
  Text: createAnimatedComponent(Text),
  View: createAnimatedComponent(View),
};
