import { useRef } from 'react';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { useFocusOnMount } from '@/ui/focus';
import { space } from '@/ui/tokens';

import { EvidenceButton } from './evidence-button';
import { WordSpace } from './fact-row';
import { FigureCard, FigureHead } from './figure-head';
import { Text } from './text';
import { UnderReview } from './under-review';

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
  /** Opens the row's detail; null under review. */
  receipt: { label: string; accessibilityLabel: string; onPress: () => void } | null;
  underReview: boolean;
  /** Reached by a deep link: focus moves here once. */
  focused: boolean;
  testID: string;
};

/** The id of the notice that stands in a held item's place in the Funding section. */
const UNDER_REVIEW_ID = 'funding.under-review';

const LINE: ViewStyle = { marginTop: space.x2 };
const UNDER: ViewStyle = { marginTop: space.x1 };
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
 * and the notes, then the receipt row, the row's only target, which opens the detail. Every row is
 * drawn the same, in the text's ink: no channel, party or side has an icon or a color. A row with
 * no amount has no bar, and a row that names no one leads with its sentence. A held row is the
 * under-review notice and nothing else, in the row's place.
 */
export function MoneyRow({
  name,
  figure,
  line,
  sideLine,
  notes,
  receipt,
  underReview,
  focused,
  testID,
}: MoneyRowProps): JSX.Element {
  const group = useRef<ViewInstance>(null);

  if (underReview) {
    return (
      <View testID={testID}>
        <UnderReview text={line} testID={UNDER_REVIEW_ID} />
      </View>
    );
  }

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
        {receipt === null ? null : (
          <EvidenceButton receipt={receipt} testID={`${testID}-receipt`} />
        )}
      </FigureCard>
    </View>
  );
}
