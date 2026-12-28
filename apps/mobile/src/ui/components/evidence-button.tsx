import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { radius, size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { Pressable } from './pressable';
import { Text } from './text';

// The room the receipt row's fill and its focus ring keep at each side of its words. The row
// reaches that far out of the column, so its words stay on the column's edge.
const SIDE = space.x2;
const REACH: ViewStyle = { marginTop: space.x2, marginHorizontal: -SIDE };
// The whole receipt row is the target, at least as high as the smallest one.
const RECEIPT: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.target,
  paddingVertical: space.x2,
  paddingHorizontal: SIDE,
};
const OVER: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  right: SIDE + size.icon.small + space.x2,
  justifyContent: 'center',
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };

export type Receipt = {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
  onLongPress?: () => void;
  onFocusChange?: (focused: boolean) => void;
  /** A control over the end of the line, before its chevron: the share icon of a row under a pointer. */
  over?: ReactNode;
};

type EvidenceButtonProps = { receipt: Receipt; testID: string };

/** A common target for the original filing or roll call behind a statement. It stands on the ground it is given. */
export function EvidenceButton({ receipt, testID }: EvidenceButtonProps): JSX.Element {
  return (
    <View style={REACH}>
      <Pressable
        role="button"
        label={receipt.accessibilityLabel}
        onPress={receipt.onPress}
        {...(receipt.onLongPress === undefined ? {} : { onLongPress: receipt.onLongPress })}
        {...(receipt.onFocusChange === undefined ? {} : { onFocusChange: receipt.onFocusChange })}
        feedback="moveAndFill"
        hover="fill"
        radius={radius.small}
        testID={testID}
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
      {receipt.over == null ? null : (
        // The place alone takes no press: the line under it stays one target to its end.
        <View style={OVER} pointerEvents="box-none" testID={`${testID}-over`}>
          {receipt.over}
        </View>
      )}
    </View>
  );
}
