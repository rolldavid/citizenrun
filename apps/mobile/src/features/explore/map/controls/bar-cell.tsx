// One control of the bar over a tablet's and a desktop's map: its icon, and its word where there is room.
import type { JSX, ReactNode, Ref } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { Tooltip } from '@/ui/components/tooltip';
import type { IconName } from '@/ui/icons';
import { radius, rule, size, space } from '@/ui/tokens';

// The corner of a cell runs with the bar's own, which stands this much outside it.
const CELL_RADIUS = radius.control - (space.x1 - rule.hairline);
const CELL: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'center',
  gap: space.x1 + space.pip,
  minWidth: size.target,
  minHeight: size.segmented,
  paddingHorizontal: space.x2,
};

export type BarCellProps = {
  icon: IconName;
  /** The accessible name. */
  label: string;
  /** What the cell shows beside its icon; left out, the icon stands alone under a tooltip. */
  word?: string;
  /** The icon stands behind the word: it opens something. */
  opens?: boolean;
  disabled?: boolean;
  onPress: () => void;
  testID: string;
  ref?: Ref<HostInstance>;
  children?: ReactNode;
};

/** One control of the bar. */
export function BarCell({
  icon,
  label,
  word,
  opens = false,
  disabled = false,
  onPress,
  testID,
  ref,
  children,
}: BarCellProps): JSX.Element {
  const tone = disabled ? 'disabled' : 'primary';
  const drawn = <Icon name={icon} size={opens ? 'small' : 'medium'} tone={tone} />;
  const cell = (
    <View {...(ref === undefined ? {} : { ref })}>
      <Pressable
        role="button"
        label={label}
        disabled={disabled}
        hover="fill"
        feedback="fill"
        radius={CELL_RADIUS}
        drawn={{ width: size.target, height: size.segmented }}
        onPress={onPress}
        testID={testID}
      >
        <View style={CELL}>
          {opens ? null : drawn}
          {word === undefined ? null : (
            <Text role="label" tone={tone} hidden={true}>
              {word}
            </Text>
          )}
          {opens ? drawn : null}
          {children}
        </View>
      </Pressable>
    </View>
  );
  return word === undefined ? <Tooltip text={label}>{cell}</Tooltip> : cell;
}
