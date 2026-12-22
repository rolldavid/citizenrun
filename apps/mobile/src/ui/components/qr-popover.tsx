import type { JSX, ReactElement, RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Popover } from './popover';
import { Text } from './text';

export type QrPopoverProps = {
  open: boolean;
  onClose: () => void;
  /** The button that opened it. */
  anchor: RefObject<HostInstance | null>;
  /** The code, or the block that stands for it while it loads. */
  qr: ReactElement;
  /** The store badges, one above the other. They may draw nothing. */
  badges: ReactElement;
  /** One line, translated: what to do with the code. It is the popover's name too. */
  text: string;
  testID: string;
};

const COLUMN: ViewStyle = { alignItems: 'center', gap: space.x3 };
// With the column's own gap, the code stands `space.x4` above what follows it.
const CODE: ViewStyle = { marginBottom: space.x1 };

/**
 * C-QrPopover: what "Get the app" opens on a desktop. A popover with the code, the two store
 * badges as the stores draw them and one line under them. It opens under its button, or over it
 * where the window ends; it has no arrow and no scrim.
 */
export function QrPopover({
  open,
  onClose,
  anchor,
  qr,
  badges,
  text,
  testID,
}: QrPopoverProps): JSX.Element {
  return (
    <Popover
      open={open}
      onClose={onClose}
      anchor={anchor}
      placement="below-start"
      width={size.qrPopover}
      padded={true}
      label={text}
      testID={testID}
    >
      <View style={COLUMN}>
        <View style={CODE}>{qr}</View>
        {badges}
        <Text role="caption" align="center">
          {text}
        </Text>
      </View>
    </Popover>
  );
}
