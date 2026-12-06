import { useRef } from 'react';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { useFocusOnMount } from '@/ui/focus';
import { radius, size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { Pressable } from './pressable';
import { Text } from './text';
import { UnderReview } from './under-review';

export type MoneyRowProps = {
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

const ROW: ViewStyle = { paddingVertical: space.x3 };
const UNDER: ViewStyle = { marginTop: space.x1 };
// A group that takes focus from code is no control, so it draws no ring of its own.
const FOCUS_TARGET: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };
// The room the receipt row's fill and its focus ring keep at each side of its words. The row
// reaches that far out of the column, so its words stay on the column's edge.
const SIDE = space.x2;
const REACH: ViewStyle = { marginTop: space.x1, marginHorizontal: -SIDE };
// The whole receipt row is the target, at least as high as the smallest one.
const RECEIPT: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.target,
  paddingVertical: space.x2,
  paddingHorizontal: SIDE,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };

/** Moves focus to `target` once, when it mounts: a row a deep link names takes the focus as it appears. */
function FocusMover({ target }: { target: RefObject<ViewInstance | null> }): null {
  useFocusOnMount(target);
  return null;
}

/**
 * C-MoneyRow: one filed fact about money. The sentence in body, the comparison and the notes under
 * it in the secondary caption, then the receipt row, the row's only target, which opens the detail.
 * The amount stays inside its sentence at the sentence's weight; no channel has an icon or a color,
 * and every channel is drawn the same. A held row is the under-review notice and nothing else, in
 * the row's place.
 */
export function MoneyRow({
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
      <View style={ROW} testID={testID}>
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
      style={focused ? [ROW, FOCUS_TARGET] : ROW}
      testID={testID}
      {...(focused ? { tabIndex: -1 as const } : {})}
    >
      {focused ? <FocusMover target={group} /> : null}
      <Text role="body" selectable={true}>
        {line}
      </Text>
      {sideLine === null ? null : (
        <View style={UNDER}>
          <Text role="caption" tone="secondary">
            {sideLine}
          </Text>
        </View>
      )}
      {notes.map((note, index) => (
        <View key={index} style={UNDER}>
          <Text role="caption" tone="secondary">
            {note}
          </Text>
        </View>
      ))}
      {receipt === null ? null : (
        <View style={REACH}>
          <Pressable
            role="button"
            label={receipt.accessibilityLabel}
            onPress={receipt.onPress}
            feedback="moveAndFill"
            hover="fill"
            radius={radius.small}
            testID={`${testID}-receipt`}
          >
            <View style={RECEIPT}>
              <View style={WORDS}>
                <Text role="meta" tone="secondary">
                  {receipt.label}
                </Text>
              </View>
              <Icon name="chevronRight" size="small" tone="secondary" />
            </View>
          </Pressable>
        </View>
      )}
    </View>
  );
}
