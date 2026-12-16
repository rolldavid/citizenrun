import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Pressable } from '@/ui/components/pressable';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { radius } from '@/ui/tokens';

import { FIXTURE_ALT_TEXT, FixtureRunAgainstCanvas } from './fixture-canvas';

// A pager of two pages for the card shell's pager box: the same office canvas twice, each under a
// link of its own. It stands for a carousel, which is built on the shell, and pages by a swipe alone.

const FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

/** The label the box round the pager takes: where its first page stands. */
export const FIXTURE_PAGER_LABEL = 'Page 1 of 2';

/** The name of each page's link: the alt text of its canvas, with which page it is. */
export function fixturePagerPageName(page: number): string {
  return `Page ${String(page)} of 2. ${FIXTURE_ALT_TEXT.known}`;
}

/** Two 4:5 pages side by side in a paging scroll view as wide as the layout's canvas. */
export function FixturePager({ href, testID }: { href: string; testID: string }): JSX.Element {
  const { canvasWidth } = useBreakpoint();
  const page: ViewStyle = { width: canvasWidth, height: canvasWidth / (4 / 5), overflow: 'hidden' };
  return (
    <ScrollView
      style={FILL}
      horizontal={true}
      pagingEnabled={true}
      showsHorizontalScrollIndicator={false}
      testID={testID}
    >
      {[1, 2].map((number) => (
        <View key={number} style={page}>
          {/* The canvas reaches no screen reader: its link says its alt text. */}
          <View
            aria-hidden={true}
            accessibilityElementsHidden={true}
            importantForAccessibility="no-hide-descendants"
          >
            <FixtureRunAgainstCanvas variant="known" />
          </View>
          <View style={FILL}>
            <Pressable
              role="link"
              href={href}
              label={fixturePagerPageName(number)}
              feedback="none"
              hover="none"
              radius={radius.none}
              testID={`${testID}-page-${String(number)}`}
            >
              <View style={page} />
            </Pressable>
          </View>
        </View>
      ))}
    </ScrollView>
  );
}
