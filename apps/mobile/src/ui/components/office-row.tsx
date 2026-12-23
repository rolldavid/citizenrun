import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useLargerText } from './crowded-beside';
import { DeadlineLine } from './deadline-line';
import { ListRow, RowNameContext } from './list-row';
import type { ListRowProps } from './list-row';
import { OfficeTile } from './office-tile';
import { Tag } from './tag';
import { Text } from './text';

export type OfficeRowProps = {
  /** The office type's illustration id, for a `md` C-OfficeTile. */
  illustration: string | null;
  /** The office's title. */
  title: string;
  /** One line built by presentOfficeRow: place and pay, or a status the caller words. */
  line: string;
  /**
   * What winning took and takes, as one line of clauses under `line` (D-943, D-948); null draws
   * nothing.
   */
  win: string | null;
  /** The closing text (C-DeadlineLine), with its date; null when the row shows none. */
  deadline: string | null;
  /** A C-Flag label when seven days or fewer remain; drawn before `deadline`. */
  flag: string | null;
  /** One C-Tag at the right, always `outline`: "Running", "Not verified". */
  tag: string | null;
  /** A small C-FollowButton or C-Button; never Run. */
  action: ReactElement | null;
  href: string;
  testID: string;
};

// Out of the row's layout, so a word space takes no room in it.
const WORD_SPACE: ViewStyle = { position: 'absolute' };

/**
 * A space between two parts of what the row says. Each part stands in a box of its own with
 * nothing between them in the page's text, where the last word of one would run into the first
 * word of the next. It draws nothing and no screen reader meets it.
 */
function WordSpace(): JSX.Element {
  return (
    <View style={WORD_SPACE}>
      <Text role="caption" hidden={true}>
        {' '}
      </Text>
    </View>
  );
}

/** A sentence without its full stop: the row's name closes each of its parts itself. */
function withoutFullStop(sentence: string | null): string | null {
  return sentence !== null && sentence.endsWith('.') ? sentence.slice(0, -1) : sentence;
}

/**
 * C-OfficeRow: an office as one row of a list of many. The office's tile, its title over two lines
 * at most, the row line, the win line where there is one, and under it the closing date after a
 * flag at seven days or fewer; at the right the action, else the tag, else a chevron. On a narrow
 * screen with larger text the action stands under the words, so the title keeps its words whole.
 * It never carries a Run button, a meter, a canvas or a photo, and never a day count without its
 * date.
 */
export function OfficeRow({
  illustration,
  title,
  line,
  win,
  deadline,
  flag,
  tag,
  action,
  href,
  testID,
}: OfficeRowProps): JSX.Element {
  // The row line is one line at the default text size; with larger text it wraps, so a place and
  // its pay are never cut short.
  const lineCut = useLargerText() ? {} : { numberOfLines: 1 };
  const trailing: ListRowProps['trailing'] =
    action !== null
      ? { kind: 'action', node: action }
      : tag !== null
        ? // C-OfficeRow's tag is always outline: a status drawn solid is worded in the line.
          { kind: 'tag', node: <Tag label={tag} variant="outline" /> }
        : { kind: 'chevron' };
  // The name says what the row prints, in the order it is drawn: the title, the line, the win
  // line, then the flag before the date. A last result is a sentence, and brings its own full stop.
  // The tag is said last, where it is drawn: an action in its place is a control of its own.
  const said = [
    title,
    line,
    withoutFullStop(win),
    deadline === null ? null : flag,
    deadline,
    trailing.kind === 'tag' ? tag : null,
  ]
    .filter((part): part is string => part !== null && part !== '')
    .join('. ');

  return (
    <RowNameContext.Provider value={said}>
      <ListRow
        size="regular"
        form="floating"
        // The title names the office.
        leading={<OfficeTile illustration={illustration} size="md" decorative={true} />}
        title={title}
        subtitle={
          <View>
            <WordSpace />
            <Text role="caption" tone="secondary" {...lineCut}>
              {line}
            </Text>
            {win === null ? null : (
              <>
                <WordSpace />
                {/* It wraps: a figure is never cut with an ellipsis. */}
                <Text role="caption" tone="secondary">
                  {win}
                </Text>
              </>
            )}
            {deadline === null ? null : (
              <>
                <WordSpace />
                <DeadlineLine variant="row" text={deadline} flagLabel={flag} />
              </>
            )}
          </View>
        }
        trailing={trailing}
        href={href}
        testID={testID}
      />
    </RowNameContext.Provider>
  );
}
