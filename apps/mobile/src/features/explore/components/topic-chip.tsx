import type { JSX, Ref } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { Icon } from '@/ui/components/icon';
import { IssueTile } from '@/ui/components/issue-tile';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useFade } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import type { Topic } from './present-topics';

export type TopicChipProps = {
  topic: Topic;
  /** The list and the map show this topic alone, or every one for "All issues". */
  selected: boolean;
  onFilter: () => void;
  onHeart: () => void;
  /** A cell of the panel: as wide as its cell, with its whole name. */
  fills?: boolean;
  /** False for the targets of a row that is one Tab stop, but for the one that is the stop. */
  filterFocusable?: boolean;
  heartFocusable?: boolean;
  filterRef?: Ref<ViewInstance>;
  heartRef?: Ref<ViewInstance>;
  onFilterFocus?: (focused: boolean) => void;
  onHeartFocus?: (focused: boolean) => void;
};

const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const ROOT: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'stretch',
  minHeight: size.chip,
  borderRadius: radius.control,
};
// The label and the heart meet in a straight edge.
const SQUARE_END = { borderTopRightRadius: 0, borderBottomRightRadius: 0 } as const;
const SQUARE_START = { borderTopLeftRadius: 0, borderBottomLeftRadius: 0 } as const;
const LABEL: ViewStyle = { flexShrink: 1 };
const FILLS: ViewStyle = { flexGrow: 1 };
const INSET = (size.chip - size.chipSmall) / 2;
const FACE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  flexGrow: 1,
  minHeight: size.chip,
  paddingVertical: space.x1,
  paddingLeft: INSET,
};
const GLYPH: ViewStyle = {
  width: size.chipSmall,
  height: size.chipSmall,
  alignItems: 'center',
  justifyContent: 'center',
};
// In the row no column of tiles has to be kept: the sign stands as near to its words as a tile does.
const GLYPH_IN_ROW: ViewStyle = { paddingLeft: space.x3 - INSET };
const NAME: ViewStyle = { flexShrink: 1 };
const HEART: ViewStyle = {
  flexGrow: 1,
  width: size.target,
  minHeight: size.target,
  alignItems: 'center',
  justifyContent: 'center',
};

/**
 * One topic with its two controls, side by side and never one in the other: the label filters, the
 * heart saves. The chosen topic stands on the blue tint in a cobalt line and keeps its heart as it is,
 * so what is shown and what is liked are read apart. "All issues" has no heart. Under a pointer each
 * control shades its own part of the chip, up to a straight edge between the two, and the line lies
 * over both.
 */
export function TopicChip({
  topic,
  selected,
  onFilter,
  onHeart,
  fills = false,
  filterFocusable = true,
  heartFocusable = true,
  filterRef,
  heartRef,
  onFilterFocus,
  onHeartFocus,
}: TopicChipProps): JSX.Element {
  const theme = useTheme();
  const chosen = useFade(selected);
  const { heart } = topic;
  const tone = selected ? 'brand' : 'primary';
  return (
    <View
      style={[
        ROOT,
        fills ? FILLS : null,
        { backgroundColor: theme.color.surface },
        elevationStyle(theme.name, 'raised'),
      ]}
    >
      <Animated.View
        style={[
          COVER,
          { borderRadius: radius.control, backgroundColor: theme.color.tintBlue },
          chosen,
        ]}
        pointerEvents="none"
      />
      <View style={[LABEL, fills ? FILLS : null]}>
        <Pressable
          role="checkbox"
          label={topic.filterLabel}
          state={{ checked: selected }}
          haptic="selection"
          hover="fill"
          feedback="fill"
          radius={radius.control}
          {...(heart === null ? {} : { joins: SQUARE_END })}
          stretch={true}
          within={fills}
          focusable={filterFocusable}
          testID={`${EXPLORE_TEST_IDS.chips}-${topic.id}`}
          onPress={onFilter}
          {...(filterRef === undefined ? {} : { ref: filterRef })}
          {...(onFilterFocus === undefined ? {} : { onFocusChange: onFilterFocus })}
        >
          <View style={[FACE, { paddingRight: heart === null ? space.x3 : fills ? 0 : space.x1 }]}>
            {topic.issueId === null ? (
              <View style={fills ? GLYPH : GLYPH_IN_ROW}>
                <Icon name={selected ? 'check' : 'layers'} size="medium" tone={tone} />
              </View>
            ) : (
              <IssueTile issueId={topic.issueId} size="chip" />
            )}
            <View style={NAME}>
              <Text role="label" tone={tone} {...(fills ? {} : { numberOfLines: 1 })}>
                {fills ? topic.fullName : topic.name}
              </Text>
            </View>
          </View>
        </Pressable>
      </View>
      {heart === null ? null : (
        <View>
          <Pressable
            role="button"
            label={heart.label}
            haptic="selection"
            hover="fill"
            pressScale="icon"
            radius={radius.control}
            joins={SQUARE_START}
            stretch={true}
            focusable={heartFocusable}
            testID={`${EXPLORE_TEST_IDS.heart}-${topic.id}`}
            onPress={onHeart}
            {...(heartRef === undefined ? {} : { ref: heartRef })}
            {...(onHeartFocus === undefined ? {} : { onFocusChange: onHeartFocus })}
          >
            <View style={HEART}>
              <Icon
                name={heart.liked ? 'heartFilled' : 'heart'}
                size="medium"
                tone={heart.liked ? 'brand' : 'secondary'}
              />
            </View>
          </Pressable>
        </View>
      )}
      <Animated.View
        style={[
          COVER,
          {
            borderRadius: radius.control,
            borderWidth: rule.tab,
            borderColor: theme.color.brandText,
          },
          chosen,
        ]}
        pointerEvents="none"
      />
    </View>
  );
}
