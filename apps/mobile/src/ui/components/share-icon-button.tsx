import type { JSX } from 'react';

import { useSharePress } from '@/lib/shares-open';

import { IconButton } from './icon-button';
import type { IconButtonProps } from './icon-button';
import { useSheetOpen } from './sheet-open';

export type ShareIconButtonProps = Omit<IconButtonProps, 'icon' | 'busy' | 'href' | 'onPress'> & {
  onPress: () => void;
  /** Called once the window stands: a sheet that holds the button closes under it. */
  onStands?: () => void;
};

/** The share icon: C-IconButton that shows it waits while the window it asked for is on its way. */
export function ShareIconButton({
  onPress,
  onStands,
  ...button
}: ShareIconButtonProps): JSX.Element {
  const { waiting, press } = useSharePress(onPress, onStands, useSheetOpen());
  return <IconButton {...button} icon="share" busy={waiting} onPress={press} />;
}
