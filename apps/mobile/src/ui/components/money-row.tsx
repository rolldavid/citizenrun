import { useRef } from 'react';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { useFocusOnMount } from '@/ui/focus';
import { size, space } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { FigureCard, FigureHead } from './figure-head';
import { Link } from './link';
import { Text } from './text';

export type MoneyRowProps = {
  /** Whose row it is, over the sentence; null for a row that names no one, which is its sentence. */
  name: string | null;
  /**
   * The amount the sentence states, worded, and how long its bar is against the largest amount of
   * its group; null for a row sent with no amount. `share` is null where there is nothing to
   * compare with.
   */
  figure: { text: string; share: number | null } | null;
  /** The row's sentence. */
  line: string;
  /** The comparison beside the figure: the legal limit, the median among campaigns, or the spender's context. */
  sideLine: string | null;
  /** Lines under the comparison, in the order given. */
  notes: readonly string[];
  /** The committee's own page; null for a row of anyone else. */
  committee: { label: string; said: string; href: string } | null;
  /** Reached by a deep link: focus moves here once. */
  focused: boolean;
  testID: string;
};

const LINE: ViewStyle = { marginTop: space.x2 };
const UNDER: ViewStyle = { marginTop: space.x1 };
// The way to the committee's page, on a line as high as a target.
const COMMITTEE: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const COMMITTEE_LINE = { role: 'caption' } as const;
// A group that takes focus from code is no control, so it draws no ring of its own.
const FOCUS_TARGET: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

/** Moves focus to `target` once, when it mounts: a row a deep link names takes the focus as it appears. */
function FocusMover({ target }: { target: RefObject<ViewInstance | null> }): null {
  useFocusOnMount(target);
  return null;
}

/**
 * C-MoneyRow: one filed fact about money, on a card of its own. The name and the amount lead, with
 * a thin bar under them; the whole sentence follows in the secondary caption with the comparison
 * and the notes, then the way to the committee's page, the row's only target. Every row is drawn the
 * same, in the text's ink: no channel, party or side has an icon or a color. A row with no amount has
 * no bar, and a row that names no one leads with its sentence.
 */
export function MoneyRow({
  name,
  figure,
  line,
  sideLine,
  notes,
  committee,
  focused,
  testID,
}: MoneyRowProps): JSX.Element {
  const group = useRef<ViewInstance>(null);

  // What the row says: its sentence, its comparison and its notes, one after another.
  const said = [line, ...(sideLine === null ? [] : [sideLine]), ...notes].join(' ');
  return (
    <View
      ref={group}
      role="group"
      aria-label={said}
      style={focused ? FOCUS_TARGET : null}
      testID={testID}
      {...(focused ? { tabIndex: -1 as const } : {})}
    >
      {focused ? <FocusMover target={group} /> : null}
      <FigureCard>
        {name === null ? (
          <Text role="body" selectable={true}>
            {line}
          </Text>
        ) : (
          <>
            <FigureHead name={name} figure={figure?.text ?? null} share={figure?.share ?? null} />
            <WordSpace />
            <View style={LINE}>
              <Text role="caption" tone="secondary" selectable={true}>
                {line}
              </Text>
            </View>
          </>
        )}
        {[...(sideLine === null ? [] : [sideLine]), ...notes].map((under, index) => (
          // The lines stand in the order sent, so a line's place is its key.
          <View key={index} style={UNDER}>
            <Text role="caption" tone="secondary">
              {under}
            </Text>
          </View>
        ))}
        {committee === null ? null : (
          <Link
            href={committee.href}
            row={COMMITTEE}
            line={COMMITTEE_LINE}
            label={committee.said}
            testID={`${testID}-committee`}
          >
            {committee.label}
          </Link>
        )}
      </FigureCard>
    </View>
  );
}
