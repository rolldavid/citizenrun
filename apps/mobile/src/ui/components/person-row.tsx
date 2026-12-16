import type { JSX, ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Avatar } from './avatar';
import { WordSpace } from './fact-row';
import { useCrowdedBeside, useLargerText } from './crowded-beside';
import { ListRow, RowNameContext } from './list-row';
import type { ListRowProps } from './list-row';
import { Tag } from './tag';
import { Text } from './text';

export type PersonRowProps = {
  /** The person's photo; null draws the initials. */
  image: { key: string; url: string } | null;
  name: string | null;
  /** In meta after the name; null for a person from public records. */
  handle: string | null;
  /** Give a named account's full handle a separate line when comparing search matches. */
  stackHandle?: boolean;
  /** A caption line: an office and place, a filing, a reason. It wraps where it is long. */
  line: string | null;
  /** A status or a party word (PC6A-14). */
  tag: { label: string; variant: 'solid' | 'outline' } | null;
  /** A small C-FollowButton or C-Button. */
  action: ReactElement | null;
  /** Null: not a link (a blocked account, a roster-only person). */
  href: string | null;
  testID: string;
};

// The tag, then the line; the line goes under a tag too wide to share its row.
const TAGGED_LINE: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
  marginTop: space.x1,
};
const LINE: ViewStyle = { flexShrink: 1 };
// The handle takes the room the name leaves, and is cut short before the name is.
const HANDLE: ViewStyle = { flex: 1, minWidth: 0 };
// Where an action crowds the words, and with larger text, the handle keeps its own width: it stays
// beside the name when the line holds it whole and goes under the name when it does not.
const HANDLE_WHOLE: ViewStyle = { flexShrink: 1, minWidth: 0 };

/** A handle as it is written. */
const AT = '@';

/**
 * C-PersonRow: a person or an account as one row of C-ListRow. A round avatar, the name with the
 * handle after it as it is written, or the handle alone for an account with no name, a caption line, and at the right the action, else the tag, else a chevron on a
 * link. With both a tag and an action the tag moves in front of the line. The line is never cut:
 * it wraps and the row grows with it, at any text size, and a tag at the right goes under the words
 * where the row cannot hold both. With larger text the handle is never cut either, and on a narrow
 * screen the action stands under the words. Every person gets the same row: no adjective, no party
 * color, no different look for a holder and a challenger.
 */
export function PersonRow({
  image,
  name,
  handle,
  stackHandle = false,
  line,
  tag,
  action,
  href,
  testID,
}: PersonRowProps): JSX.Element {
  const mark = tag === null ? null : <Tag label={tag.label} variant={tag.variant} />;
  const written = handle === null ? null : AT + handle;
  const tagInLine = mark !== null && action !== null;
  const crowded = useCrowdedBeside(action !== null);
  // With larger text the handle is kept whole too, beside an action or not, and is never cut: a
  // handle longer than a full line takes a second one.
  const larger = useLargerText();
  const whole = crowded || larger;
  const handleCut = larger ? {} : { numberOfLines: 1 };

  // Word spaces keep the printed parts apart in the page's text, so it reads as the row's name does.
  const detail: ReactNode = tagInLine ? (
    <View style={TAGGED_LINE}>
      {/* The space stands at the tag's top, so it is on screen whenever the tag's word is. */}
      <View>
        <WordSpace />
        {mark}
      </View>
      {line === null ? null : (
        <View style={LINE}>
          <WordSpace />
          <Text role="caption" tone="secondary">
            {line}
          </Text>
        </View>
      )}
    </View>
  ) : line === null ? null : (
    // A string would be cut at one line: the line is given as text that wraps.
    <>
      <WordSpace />
      <Text role="caption" tone="secondary">
        {line}
      </Text>
    </>
  );
  const stacked = stackHandle && name !== null && written !== null;
  const subtitle = stacked ? (
    <>
      <WordSpace />
      <Text role="meta" tone="secondary">
        {written}
      </Text>
      {detail}
    </>
  ) : (
    detail
  );
  // The name says everything the row prints, in the order it is drawn: the name or the handle, the
  // handle after a name, then the tag before the line when it shares the line, else after it.
  const label = tag === null ? null : tag.label;
  const said = [
    name ?? written,
    name === null ? null : written,
    tagInLine ? label : null,
    line,
    tagInLine ? null : label,
  ]
    .filter((part): part is string => part !== null && part !== '')
    .join('. ');
  const trailing: ListRowProps['trailing'] =
    action !== null
      ? { kind: 'action', node: action }
      : mark !== null
        ? { kind: 'tag', node: mark }
        : href !== null
          ? { kind: 'chevron' }
          : undefined;

  return (
    <RowNameContext.Provider value={said}>
      <ListRow
        size="regular"
        form="floating"
        // The name is printed beside it.
        leading={<Avatar size="sm" image={image} name={name} handle={handle} decorative={true} />}
        title={name ?? written ?? ''}
        {...(stacked || name === null || written === null
          ? {}
          : {
              titleSuffix: (
                <View style={whole ? HANDLE_WHOLE : HANDLE}>
                  <WordSpace />
                  <Text role="meta" tone="secondary" {...handleCut}>
                    {written}
                  </Text>
                </View>
              ),
            })}
        {...(subtitle === null ? {} : { subtitle })}
        {...(trailing === undefined ? {} : { trailing })}
        {...(href === null ? {} : { href })}
        testID={testID}
      />
    </RowNameContext.Provider>
  );
}
