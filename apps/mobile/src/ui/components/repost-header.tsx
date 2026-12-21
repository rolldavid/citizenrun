import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { Pressable } from './pressable';
import { Text } from './text';

export type RepostHeaderProps = {
  /** One sentence: "Reposted by Renee Castillo and 2 others", "Dana Okafor shared an office". */
  text: string;
  /** Where the row goes; without it the row is plain text. */
  href?: string;
  /** Set on the row itself, for an id no part of the card derives. */
  testID?: string;
};

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  columnGap: space.x2,
  minHeight: size.repostBlock,
};
// The sentence wraps beside the icon and is never cut.
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
// A row that goes somewhere keeps room for its fill at each side, and its icon stays where a plain
// row's is.
const LINK_ROOM: ViewStyle = { marginHorizontal: -space.x2 };
const LINK_ROW: ViewStyle = { ...ROW, paddingHorizontal: space.x2 };
/** What a linked row draws at least: the smallest target wide, and its own height. */
const DRAWN = { width: size.target, height: size.repostBlock };

/** The id of a linked row whose caller names none: the row is the header's only part. */
const OWN_TEST_ID = 'repost-header';

/**
 * C-RepostHeader: the one line over a repost or a shared office, above the card's header. A small
 * repost icon, which says nothing by itself, and one caption sentence in the secondary color. The
 * card under it is the original, unchanged. No avatar and no note: a single sharer's note is the
 * first row of the card's meta block.
 */
export function RepostHeader({ text, href, testID }: RepostHeaderProps): JSX.Element {
  const words = (
    <>
      <Icon name="repost" size="small" tone="secondary" />
      <View style={WORDS}>
        <Text role="caption" tone="secondary">
          {text}
        </Text>
      </View>
    </>
  );
  if (href === undefined) {
    return (
      <View style={ROW} {...(testID === undefined ? {} : { testID })}>
        {words}
      </View>
    );
  }
  return (
    <View style={LINK_ROOM}>
      <Pressable
        role="link"
        href={href}
        label={text}
        drawn={DRAWN}
        feedback="fill"
        hover="fill"
        testID={testID ?? OWN_TEST_ID}
      >
        <View style={LINK_ROW}>{words}</View>
      </Pressable>
    </View>
  );
}
