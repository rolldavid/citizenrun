import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

import { WEB_MOTION } from './eslint/left-out-names.ts';
import { heldMotion, motionProblems } from './web-motion.ts';

const ROOT = join(import.meta.dirname, '..');
const MODULE = readFileSync(join(ROOT, 'apps/mobile/web-build/motion.tsx'), 'utf8');
const HELD = heldMotion(MODULE);

/** Everything the web build may bundle of our own. */
function sources(): [file: string, text: string][] {
  return [
    'apps/mobile/app',
    'apps/mobile/src',
    'packages/cards/src',
    'packages/shared/src',
    'packages/rules/src',
  ].flatMap((folder) =>
    readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file))
      // A test and what only tests load run against the library itself, as phones do.
      .filter((file) => !/\.test\.tsx?$|(^|\/)(test|testing)\//.test(file))
      .map((file): [string, string] => {
        const path = join(ROOT, folder, file);
        return [relative(ROOT, path), readFileSync(path, 'utf8')];
      }),
  );
}

const problemsOf = (text: string): string[] =>
  motionProblems('probe.tsx', text, HELD).map((each) => each.replace('probe.tsx:', ''));

describe('the motion of the web build', () => {
  it('holds everything the app asks of the packages it stands for', () => {
    const all = sources();
    expect(
      all.filter(([, text]) => text.includes('react-native-reanimated')).length,
    ).toBeGreaterThan(50);
    expect(all.flatMap(([file, text]) => motionProblems(file, text, HELD))).toEqual([]);
  });

  it('is not passed by through a part of the gesture library that needs the whole one', () => {
    const parts = /react-native-gesture-handler\/[\w/]*(?:Reanimated|Swipeable|DrawerLayout)/;
    expect(sources().flatMap(([file, text]) => (parts.test(text) ? [file] : []))).toEqual([]);
  });

  it('is read whole: its names, what its objects have and what its motions take', () => {
    const allowed = Object.values(WEB_MOTION).flatMap(({ values }) => values);
    expect([...HELD.names].filter((name) => name !== 'SharedValue').sort()).toEqual(
      [...allowed].sort(),
    );
    expect([...(HELD.members['default'] ?? [])]).toContain('ScrollView');
    expect([...(HELD.members['Easing'] ?? [])]).toContain('bezier');
    expect([...(HELD.settings['withTiming'] ?? [])].sort()).toEqual([
      'duration',
      'easing',
      'reduceMotion',
    ]);
    expect([...(HELD.settings['withSpring'] ?? [])]).toContain('stiffness');
  });

  it.each([
    ['a name', "import { interpolate } from 'react-native-reanimated';"],
    [
      'a name beside another',
      "import Animated, { FadeIn, useSharedValue } from 'react-native-reanimated';",
    ],
    ['a renamed name', "import { runOnJS as call } from 'react-native-worklets';"],
    ['a name passed on', "export { useDerivedValue } from 'react-native-reanimated';"],
    ['everything passed on', "export * from 'react-native-reanimated';"],
    ['a namespace', "import * as All from 'react-native-reanimated';"],
    ['a late import', "const all = import('react-native-reanimated');"],
    ['a require', "const all = require('react-native-worklets');"],
    ['a file inside', "import { Easing } from 'react-native-reanimated/lib/module/Easing';"],
    ['a view', "import Animated from 'react-native-reanimated';\nconst List = Animated.FlatList;"],
    [
      'a view in a page',
      "import Moving from 'react-native-reanimated';\nconst a = <Moving.Text />;",
    ],
    ['a curve', "import { Easing } from 'react-native-reanimated';\nconst a = Easing.elastic(2);"],
    [
      'a member of a value',
      "import { useSharedValue } from 'react-native-reanimated';\nconst x = useSharedValue(0);\nx.modify((v) => v);",
    ],
    [
      'an entrance',
      "import Animated from 'react-native-reanimated';\nconst a = <Animated.View entering={from} />;",
    ],
    [
      'a setting',
      "import { withSpring } from 'react-native-reanimated';\nconst a = withSpring(1, { duration: 200 });",
    ],
    [
      'no settings',
      "import { withTiming } from 'react-native-reanimated';\nconst a = withTiming(1);",
    ],
    [
      'a way back',
      "import { withRepeat } from 'react-native-reanimated';\nconst a = withRepeat(b, 2, true);",
    ],
  ])('says so when it lacks %s', (_what, text) => {
    expect(problemsOf(text)).toHaveLength(1);
  });

  it('says nothing of types and of what it has', () => {
    expect(
      problemsOf(
        [
          "import type { DerivedValue } from 'react-native-reanimated';",
          "import Animated, { type AnimatedRef, Easing, useSharedValue, withTiming } from 'react-native-reanimated';",
          'const x = useSharedValue(0);',
          'x.set(withTiming(1, { duration: 200, easing: Easing.linear, reduceMotion: never }));',
          'const a = <Animated.View layout2={x.get()} />;',
          'other.modify();',
        ].join('\n'),
      ),
    ).toEqual([]);
  });
});
