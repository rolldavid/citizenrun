import type { JSX, ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import { Avatar } from './avatar';
import { WordSpace } from './fact-row';
import { useLargerText } from './crowded-beside';
import { ListRow, RowNameContext } from './list-row';
import type { ListRowProps } from './list-row';
import { Tag } from './tag';
import { Text, TextScaleLimit } from './text';

/** A status or a party as one word in a tag (PC6A-14, D-944). */
export type PersonRowTag = {
  text: string;
  /** 'neutral': a party, a status that is over. 'solid': a filing in force. 'unknown': not known yet. */
  variant: 'neutral' | 'solid' | 'unknown';
};

export type PersonRowProps = {
  /** The person's photo; null draws the initials. */
  image: { key: string; url: string } | null;
  name: string | null;
  /** In meta after the name; null for a person from public records. */
  handle: string | null;
  /**
   * The handle is drawn whole on a line of its own, with an action or without one: where the handle
   * is what tells one account from another.
   */
  stackHandle?: boolean;
  /** What the person does inside the body they sit in, right under the name: "Council president". */
  duty?: string | null;
  /** A caption line: an office and place, a filing, a reason. It wraps where it is long. */
  line: string | null;
  /** The line stays on one line and ends with an ellipsis; with larger text it wraps all the same. */
  cutLine?: boolean;
  /**
   * Zero to three status and party words, drawn in order (PC6A-14, D-944). A party is a word in a
   * neutral tag and never a color.
   */
  tags?: readonly PersonRowTag[];
  /** One more caption line: "Sources differ on party." */
  note?: string | null;
  /** The one-tag form, which every row gave before `tags`: drawn only where `tags` is not given. */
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
// Several tags stand in a row that wraps: a tag keeps its own width and goes to the next line.
const TAGS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.x2,
};
const TAGS_UNDER: ViewStyle = { ...TAGS, marginTop: space.x1 };
// A tag is never squeezed beside another; one wider than the whole measure ends at the measure, so
// nothing reaches past the row.
const TAG_BOX: ViewStyle = { flexShrink: 0, maxWidth: '100%', overflow: 'hidden' };
const NOTE: ViewStyle = { marginTop: space.x1 };

/**
 * The longest tag, in characters, that a phone's row holds beside its words at any text size. A
 * longer one is set under the line, where it ends at the row's measure.
 */
const LONG_TAG = 18;
/**
 * The characters of a tag that the narrowest phone's row holds on one line at the size the role is
 * drawn at. A tag is one line, so a longer share of this grows less with larger text and stays whole.
 */
const TAG_MEASURE = 28;
// The handle takes the room the name leaves, and is cut short before the name is.
const HANDLE: ViewStyle = { flex: 1, minWidth: 0 };
// With larger text the handle keeps its own width: it stays beside the name when the line holds it
// whole and goes under the name when it does not.
const HANDLE_WHOLE: ViewStyle = { flexShrink: 1, minWidth: 0 };

/** A handle as it is written. */
const AT = '@';

/**
 * C-PersonRow: a person or an account as one row of C-ListRow. A round avatar, the name with the
 * handle after it as it is written, or the handle alone for an account with no name, a caption line,
 * and at the right the action, else the tags, else a chevron on a link. Beside an action the name
 * and the handle are two lines, each cut at its end where it is long, and the row's name says them
 * whole. With both a tag and an action the tags move in front of the line. The line is not cut unless
 * the caller asks for one line: it wraps and the row grows with it, at any text size, and a tag at the right goes under the words
 * where the row cannot hold both. Two or three tags stand under the line on a phone and with larger
 * text, in a row that wraps, and no tag is squeezed. A note is one more caption line. With larger
 * text the handle is never cut either, and on a narrow screen the action stands under the words.
 * A duty is one calm line over the caption line, in the color of the text and never a tag. Every
 * person gets the same row: no adjective, no party color, no different look for a holder and
 * a challenger. A party is a word in a neutral tag (D-944).
 */
export function PersonRow({
  image,
  name,
  handle,
  stackHandle = false,
  duty = null,
  line,
  cutLine = false,
  tags,
  note = null,
  tag,
  action,
  href,
  testID,
}: PersonRowProps): JSX.Element {
  const layout = useBreakpoint();
  const shown: readonly PersonRowTag[] =
    tags ??
    (tag === null
      ? []
      : [{ text: tag.label, variant: tag.variant === 'solid' ? 'solid' : 'neutral' }]);
  const drawnTags = shown.map((item, index) => (
    <View key={`${String(index)}:${item.text}`} style={TAG_BOX}>
      {/* The space stands at the tag's top, so it is on screen whenever the tag's word is. */}
      <WordSpace />
      <TextScaleLimit max={TAG_MEASURE / item.text.length}>
        <Tag label={item.text} variant={item.variant === 'neutral' ? 'outline' : item.variant} />
      </TextScaleLimit>
    </View>
  ));
  const first = shown[0];
  // One tag is the row's own mark, as it was; several stand together in a row that wraps.
  const mark =
    first === undefined ? null : shown.length === 1 ? (
      <Tag label={first.text} variant={first.variant === 'neutral' ? 'outline' : first.variant} />
    ) : (
      <View style={TAGS}>{drawnTags}</View>
    );
  const written = handle === null ? null : AT + handle;
  const tagInLine = mark !== null && action !== null;
  // With larger text the handle is kept whole, beside an action or not, and is never cut: a handle
  // longer than a full line takes a second one.
  const larger = useLargerText();
  const handleCut = larger ? {} : { numberOfLines: 1 };
  const lineCut = cutLine ? handleCut : {};
  // Two or three tags, or one long one, take more room than a phone's row has beside the words,
  // and more than any row has with larger text: they stand under the line there, where no tag
  // reaches past the row, and the words keep the measure.
  const roomy = shown.length > 1 || (first !== undefined && first.text.length > LONG_TAG);
  const tagsUnder = !tagInLine && roomy && (layout.breakpoint === 'compact' || larger);
  const noteLine =
    note === null ? null : (
      <View style={NOTE}>
        <WordSpace />
        <Text role="caption" tone="secondary">
          {note}
        </Text>
      </View>
    );

  // Word spaces keep the printed parts apart in the page's text, so it reads as the row's name does.
  const dutyLine =
    duty === null ? null : (
      <>
        <WordSpace />
        <Text role="caption">{duty}</Text>
      </>
    );
  const lineText =
    line === null ? null : (
      // A string would be cut at one line: the line is given as text that wraps unless asked.
      <>
        <WordSpace />
        <Text role="caption" tone="secondary" {...lineCut}>
          {line}
        </Text>
      </>
    );
  const detail: ReactNode = tagInLine ? (
    <>
      {dutyLine}
      <View style={TAGGED_LINE}>
        {drawnTags}
        {line === null ? null : (
          <View style={LINE}>
            <WordSpace />
            <Text role="caption" tone="secondary" {...lineCut}>
              {line}
            </Text>
          </View>
        )}
      </View>
      {noteLine}
    </>
  ) : tagsUnder ? (
    <>
      {dutyLine}
      {lineText}
      <View style={TAGS_UNDER}>{drawnTags}</View>
      {noteLine}
    </>
  ) : dutyLine === null && lineText === null && noteLine === null ? null : (
    <>
      {dutyLine}
      {lineText}
      {noteLine}
    </>
  );
  // Beside an action the name and the handle take a line each, so the action keeps its place at any
  // width. With larger text nothing is cut, and the handle follows the name.
  const twoLines = action !== null && !larger;
  const stacked = (stackHandle || twoLines) && name !== null && written !== null;
  // A name over its handle is one line, and a name alone takes the two lines of the others. A
  // handle that stands for the name is one line, unless it is to be whole.
  const titleLines = !twoLines
    ? undefined
    : written === null
      ? 2
      : name === null && stackHandle
        ? undefined
        : 1;
  const subtitle = stacked ? (
    <>
      <WordSpace />
      <Text role="meta" tone="secondary" {...(stackHandle ? {} : handleCut)}>
        {written}
      </Text>
      {detail}
    </>
  ) : (
    detail
  );
  // The name says everything the row prints, in the order it is drawn: the name or the handle, the
  // handle after a name, then the tags before the line when they share the line, else after it;
  // the note after tags that stand under the line, and before tags at the row's end.
  const labels = shown.map((item) => item.text);
  const said = [
    name ?? written,
    name === null ? null : written,
    duty,
    ...(tagInLine ? labels : []),
    line,
    ...(tagsUnder ? labels : []),
    note,
    ...(tagInLine || tagsUnder ? [] : labels),
  ]
    .filter((part): part is string => part !== null && part !== '')
    // A part that is a sentence brings its own full stop: the parts are joined by one, not two.
    .map((part) => part.replace(/\.$/u, ''))
    .join('. ');
  const trailing: ListRowProps['trailing'] =
    action !== null
      ? { kind: 'action', node: action }
      : mark !== null
        ? // Tags under the line leave the row's end empty: the row is marked, so it takes no chevron.
          tagsUnder
          ? undefined
          : { kind: 'tag', node: mark }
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
        {...(titleLines === undefined ? {} : { titleLines })}
        {...(stacked || name === null || written === null
          ? {}
          : {
              titleSuffix: (
                <View style={larger ? HANDLE_WHOLE : HANDLE}>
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
