import { useState } from 'react';
import type { JSX, Ref } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { elevationStyle } from '@/ui/elevation';
import { useFade } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { IssueTile } from './issue-tile';
import { Pressable } from './pressable';
import { Text } from './text';

export type IssueChipProps = {
  issueId: string;
  /** The short name printed on the chip. */
  name: string;
  /** 'md' (default): a control. 'sm': a display row on a page. */
  size?: 'md' | 'sm';
  selected?: boolean;
  /** Without it the chip is display-only and has no target. */
  onPress?: () => void;
  /** Sign-up only: the star a selected chip shows at its right end. */
  star?: { starred: boolean; onToggle: () => void; label: string } | null;
  /** The accessible name; the short name when absent. A caller that prints a short name passes the full one. */
  label?: string;
  /** Default 'checkbox'. A chip of a C-ChipRow is a 'radio'; a 'button' says no checked state. */
  role?: 'button' | 'checkbox' | 'radio';
  /**
   * Default false: a raised chip on the page's ground. True: the chip stands on a card, where it is
   * filled with the well until it is chosen.
   */
  onSurface?: boolean;
  /** Default true. A C-ChipRow leaves only its current chip in the Tab order. */
  focusable?: boolean;
  /** Reaches the chip's own press target, not the star's, so a group can move focus to it. */
  ref?: Ref<ViewInstance>;
  testID: string;
};

const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
// The chip's target lies under what the chip draws and is as large as the chip.
const TARGET_LAYER: ViewStyle = { ...COVER, justifyContent: 'center' };
const TILE_COLUMN: ViewStyle = { alignSelf: 'stretch', justifyContent: 'center' };
const NAME: ViewStyle = {
  flexShrink: 1,
  justifyContent: 'center',
  paddingLeft: space.x3,
  // The room a second line of the name needs.
  paddingVertical: space.x1,
};
// Only in a cell of the grid, whose width is set: a part that grows where its parent's size is its
// content's is drawn as large as the room that parent was offered.
const FILLS_ITS_CELL: ViewStyle = { flexGrow: 1 };
// The tile of a chip is as high as a small chip, and the round tile of a small chip one step less.
const TILE_SIDE = { md: size.chipSmall, sm: size.chipSmall - 2 * space.x1 } as const;
const STAR_ZONE: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  width: size.target,
  justifyContent: 'center',
};
// The star is drawn toward the chip's end of its target, and the name runs up to the drawing, not
// to the target's edge: a short column has no room to give away, and a name cut inside a word
// reads badly.
const STAR: ViewStyle = {
  width: size.target,
  height: size.target,
  alignItems: 'flex-end',
  justifyContent: 'center',
  paddingRight: space.x2,
};
const BESIDE_STAR = space.x2 + size.icon.medium + space.x1;

/**
 * What the drawn chip is told where a target lies under it: the target carries the name and takes
 * the presses, so the drawing is passed through by a pointer and skipped by a screen reader.
 */
const UNDER_ITS_TARGET = {
  pointerEvents: 'none',
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

function Chip({
  issueId,
  name,
  size: sizeName = 'md',
  selected = false,
  onPress,
  star,
  label,
  role = 'checkbox',
  onSurface = false,
  focusable = true,
  ref,
  testID,
  fills,
}: IssueChipProps & { fills: boolean }): JSX.Element {
  const theme = useTheme();
  // C-Pressable takes its size from what it holds, so the target is given the chip's own height.
  const [height, setHeight] = useState<number | null>(null);
  const small = sizeName === 'sm';
  const least = small ? size.chipSmall : size.chip;
  const corner = small ? radius.full : radius.control;
  // The tile stands as far from the chip's left edge as from its top and its foot.
  const inset = (least - TILE_SIDE[sizeName]) / 2;
  const starred = selected && star !== undefined && star !== null ? star : null;
  const pressable = onPress !== undefined;
  const chosen = useFade(selected);

  const root: ViewStyle = {
    // A row, so the drawing is as high as the chip by stretching.
    flexDirection: 'row',
    minHeight: least,
    borderRadius: corner,
    backgroundColor: onSurface ? theme.color.well : theme.color.surface,
    ...(onSurface && !selected ? {} : elevationStyle(theme.name, selected ? 'brand' : 'raised')),
    // In a row the chip is as wide as its name; in a cell of the grid it fills the cell.
    ...(fills ? { flexGrow: 1, flexShrink: 1 } : { maxWidth: '100%' }),
  };
  const box: ViewStyle = {
    flexShrink: 1,
    flexDirection: 'row',
    borderRadius: corner,
    overflow: 'hidden',
    ...(fills ? FILLS_ITS_CELL : {}),
  };
  const drawn = (
    <View style={box} {...(pressable ? UNDER_ITS_TARGET : {})}>
      <View style={[TILE_COLUMN, { paddingLeft: inset }]}>
        <IssueTile issueId={issueId} size={small ? 'chipSmall' : 'chip'} />
      </View>
      <View
        style={[
          NAME,
          fills ? FILLS_ITS_CELL : null,
          { paddingRight: starred === null ? space.x3 : BESIDE_STAR },
        ]}
      >
        <Text
          role="label"
          tone={selected ? 'onBrand' : 'primary'}
          // In a row a name keeps to two lines. In the grid the row grows with its name, so a name
          // is never cut where a person chooses by it.
          {...(fills ? {} : { numberOfLines: 2 })}
        >
          {name}
        </Text>
      </View>
    </View>
  );

  return (
    <View
      style={root}
      {...(pressable
        ? {
            onLayout: (event: LayoutChangeEvent) => {
              setHeight(event.nativeEvent.layout.height);
            },
          }
        : // A display chip has no target to carry its id.
          { testID })}
    >
      {onPress === undefined ? null : (
        <View style={TARGET_LAYER}>
          <Pressable
            role={role}
            label={label ?? name}
            state={role === 'button' ? {} : { checked: selected }}
            haptic="selection"
            hover="fill"
            feedback="fill"
            radius={corner}
            focusable={focusable}
            testID={testID}
            onPress={onPress}
            {...(ref === undefined ? {} : { ref })}
          >
            <View style={{ height: height ?? least }} />
          </Pressable>
        </View>
      )}
      {/* The chosen fill fades in over the chip and over its hover fill: a chosen chip keeps its ground under a pointer. */}
      <Animated.View
        style={[COVER, { borderRadius: corner, backgroundColor: theme.color.selectedBg }, chosen]}
        pointerEvents="none"
      />
      {drawn}
      {starred === null ? null : (
        // Beside the chip's target, never inside it: a press on the star is the star's alone.
        <View style={STAR_ZONE}>
          <Pressable
            role="checkbox"
            label={starred.label}
            state={{ checked: starred.starred }}
            haptic="selection"
            testID={`${testID}-star`}
            onPress={starred.onToggle}
          >
            <View style={STAR}>
              <Icon name={starred.starred ? 'starFilled' : 'star'} size="medium" tone="onBrand" />
            </View>
          </Pressable>
        </View>
      )}
    </View>
  );
}

/**
 * C-IssueChip: an issue as a control, or as a display chip with no `onPress`. A raised surface chip
 * with the issue's tile set in at its left and the short name beside it; the small one is round.
 * Selected is the brand fill with the brand glow, fading in, and the tile keeps its tint. The issue
 * color is never the chip's fill or its text. In a row the chip is as wide as its name needs.
 */
export function IssueChip(props: IssueChipProps): JSX.Element {
  return <Chip {...props} fills={false} />;
}

/**
 * The chip as a cell of C-IssueGrid: it fills its cell, so the two chips of a row are one height,
 * and its name takes the lines it needs. Internal to the design system.
 */
export function IssueGridChip(props: IssueChipProps): JSX.Element {
  return <Chip {...props} fills={true} />;
}
