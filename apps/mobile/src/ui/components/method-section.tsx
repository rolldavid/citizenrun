import { Children } from 'react';
import type { JSX, ReactNode, Ref } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Text } from './text';

export type MethodSectionProps = {
  /** The section's place in the page's address, without the '#'. */
  anchor: string;
  title: string;
  children: ReactNode;
  /** Reaches the heading's holder, so a screen can move focus to it when a hash names the section. */
  ref?: Ref<ViewInstance>;
  testID: string;
};

/** What only the web reads of a holder that takes focus from code and is no stop for the Tab key. */
type WebFocusProps = { tabIndex?: -1 };

const SECTION: ViewStyle = { marginTop: space.x8 };
// The heading takes focus from code and is no control, so it draws no ring.
const HEADING: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };
const CONTENT: ViewStyle = { marginTop: space.x3, gap: space.x3 };

/**
 * C-MethodSection: one section of the page that says how things are counted. Room above it, its
 * title as a level 2 heading, then what it holds, evenly spaced. On the web the heading's holder
 * carries the anchor as its id, so the page's address can name the section, and it can take focus
 * from code. Type and rules only: no drawing, no color and no chart.
 */
export function MethodSection({
  anchor,
  title,
  children,
  ref,
  testID,
}: MethodSectionProps): JSX.Element {
  const focusable: WebFocusProps = { tabIndex: -1 };
  return (
    <View style={SECTION} testID={testID}>
      <View ref={ref} nativeID={anchor} style={HEADING} {...focusable}>
        <Text role="heading" heading={2}>
          {title}
        </Text>
      </View>
      {Children.count(children) === 0 ? null : <View style={CONTENT}>{children}</View>}
    </View>
  );
}
