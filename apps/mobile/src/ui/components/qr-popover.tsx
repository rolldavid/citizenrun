import type { JSX, ReactElement, RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Popover } from './popover';

export type QrPopoverProps = {
  open: boolean;
  onClose: () => void;
  /** The button that opened it. */
  anchor: RefObject<HostInstance | null>;
  /** The code, or the block that stands for it while it loads. */
  qr: ReactElement;
  /** The store badges, one above the other. They may draw nothing. */
  badges: ReactElement;
  /** The popover's name, for a screen reader: what to do with the code. */
  label: string;
  testID: string;
};

const COLUMN: ViewStyle = { alignItems: 'center', gap: space.x4 };

/**
 * C-QrPopover: what "Get the app" opens on a desktop. A popover with the code and the two store
 * badges as the stores draw them. It opens under its button, or over it
 * where the window ends; it has no arrow and no scrim.
 */
export function QrPopover({
  open,
  onClose,
  anchor,
  qr,
  badges,
  label,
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
      label={label}
      testID={testID}
    >
      <View style={COLUMN}>
        {qr}
        {badges}
      </View>
    </Popover>
  );
}
