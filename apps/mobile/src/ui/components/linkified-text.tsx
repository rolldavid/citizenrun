import { linkify, typeRoles } from '@citizenrun/shared';
import { useRecyclingState } from '@shopify/flash-list';
import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import { Link } from './link';
import { Pressable } from './pressable';
import { Text } from './text';
import type { TextTone } from './text';

export type LinkifiedTextProps = {
  /** What a person wrote: drawn as it is, with its https links made links. */
  text: string;
  role: 'body' | 'caption';
  tone?: TextTone;
  /** Nested C-Text drawn before the text, followed by one space: a caption's handle. */
  prefix?: ReactNode;
  /** Cut after this many lines; without it everything is drawn. */
  numberOfLines?: number;
  /** The word that draws the rest; needed with `numberOfLines`. */
  moreLabel?: string;
  /** The text is cut again when this changes: a recycled cell. */
  resetKey?: string;
  testID: string;
};

/** How much taller the whole text must be than the cut one before it counts as cut. */
const HEIGHT_SLACK = 1;

// The whole text, drawn over the cut one for its height alone: never seen, pressed or read out.
const MEASURE: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  left: 0,
  opacity: 0,
  pointerEvents: 'none',
};
const MORE: ViewStyle = { alignSelf: 'flex-start' };
// The next row of a card's meta block stands this close under the word.
const MORE_ROOM = { bottom: space.x2 };

/**
 * Text a person wrote, in one line of type: every https link in it is a link that opens outside the
 * app and says on the web that a person wrote it (L-links); everything else, an http address
 * included, stays text. No part of it is ever joined into a sentence of the app's own. Cut to a
 * number of lines, it draws the word that shows the rest only when there is a rest: the whole text
 * is laid out unseen over the cut one, and the two heights are compared. Pressing the word draws
 * everything in place, with a cut.
 */
export function LinkifiedText({
  text,
  role,
  tone,
  prefix,
  numberOfLines,
  moreLabel,
  resetKey,
  testID,
}: LinkifiedTextProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  // Per-item state in a recycled cell (D-178): another text starts cut.
  const [expanded, setExpanded] = useRecyclingState(false, [resetKey]);
  const [cutHeight, setCutHeight] = useState<number | null>(null);
  const [wholeHeight, setWholeHeight] = useState<number | null>(null);

  const cut = numberOfLines !== undefined && !expanded;
  const hasMore =
    cut && cutHeight !== null && wholeHeight !== null && wholeHeight > cutHeight + HEIGHT_SLACK;
  const lead = prefix === undefined ? null : <>{prefix} </>;
  // One line of the word at the text size in use: what the press target is drawn as high as.
  const line = typeRoles[role].lineHeight * theme.textScale * layout.fontScale;

  return (
    <View>
      <View
        testID={`${testID}-lines`}
        onLayout={(event: LayoutChangeEvent) => {
          setCutHeight(event.nativeEvent.layout.height);
        }}
      >
        <Text
          role={role}
          {...(tone === undefined ? {} : { tone })}
          {...(cut ? { numberOfLines } : {})}
          testID={testID}
        >
          {lead}
          {linkify(text).map((segment, at) =>
            segment.type === 'link' ? (
              <Link
                // The segments of one text never change places.
                key={at}
                href={segment.href}
                external={true}
                userContent={true}
                variant="inline"
                label={segment.value}
                testID={`${testID}-link`}
              >
                {segment.value}
              </Link>
            ) : (
              segment.value
            ),
          )}
        </Text>
      </View>
      {cut ? (
        <View
          style={MEASURE}
          testID={`${testID}-whole`}
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
          onLayout={(event: LayoutChangeEvent) => {
            setWholeHeight(event.nativeEvent.layout.height);
          }}
        >
          {/* Plain text all through: a link here would be a second place for focus to stop. */}
          <Text role={role} {...(tone === undefined ? {} : { tone })}>
            {lead}
            {text}
          </Text>
        </View>
      ) : null}
      {hasMore && moreLabel !== undefined ? (
        <View style={MORE}>
          <Pressable
            role="button"
            label={moreLabel}
            drawn={{ width: size.target, height: line }}
            room={MORE_ROOM}
            testID={`${testID}-more`}
            onPress={() => {
              setExpanded(true);
            }}
          >
            <Text role={role} tone="secondary">
              {moreLabel}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
