import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { Icon } from './icon';
import { Pressable } from './pressable';
import { Text } from './text';

export type TopicMoneyLineProps = {
  /** The one sentence under a topic that names listed committees, as it was sent. */
  line: string;
  /** The fixed sentence that says what the line does and does not show. */
  footer: string;
  /** The rows of Funding the line names. */
  href: string | null;
  /** Called as the line is followed. */
  onPress?: () => void;
  testID: string;
};

const UNDER: ViewStyle = { marginTop: space.x1 };
// The sentence with its mark after it; a sentence that wraps gives the mark its room.
const LINE: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const GIVES_WAY: ViewStyle = { flexShrink: 1 };

/**
 * What a pressable line draws at the least: one line of caption text. Its target reaches past that,
 * above and below, up to the smallest target.
 */
const LINE_DRAWN = {
  width: size.target,
  height: typography.caption.style.lineHeight ?? size.target,
};

/**
 * C-TopicMoneyLine: the one line under a topic that names the listed committees, and its footer,
 * in the type of the votes' own sentences: no larger and no heavier than they are.
 * The sentence as it was sent, with every name plain text inside it; where it leads somewhere the
 * whole sentence is one target. The footer always stands under the line and is read after it.
 * Nothing here is an amount, a count, a date or a quote of its own, and no name is a link, a tag
 * or a chip.
 */
export function TopicMoneyLine({
  line,
  footer,
  href,
  onPress,
  testID,
}: TopicMoneyLineProps): JSX.Element {
  return (
    <View>
      {href === null ? (
        <Text role="caption" tone="secondary" selectable={true} testID={testID}>
          {line}
        </Text>
      ) : (
        <Pressable
          role="link"
          label={line}
          href={href}
          {...(onPress === undefined ? {} : { onPress })}
          drawn={LINE_DRAWN}
          testID={testID}
        >
          <View style={LINE}>
            <View style={GIVES_WAY}>
              <Text role="caption" tone="secondary">
                {line}
              </Text>
            </View>
            <Icon name="chevronRight" size="small" tone="secondary" />
          </View>
        </Pressable>
      )}
      <View style={UNDER}>
        <Text role="caption" tone="secondary" selectable={true}>
          {footer}
        </Text>
      </View>
    </View>
  );
}
