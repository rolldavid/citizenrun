import type { JSX } from 'react';

import { useSharePress } from '@/lib/shares-open';

import { IconButton } from './icon-button';
import type { IconButtonProps } from './icon-button';

export type ShareIconButtonProps = Omit<IconButtonProps, 'icon' | 'busy' | 'href' | 'onPress'> & {
  onPress: () => void;
};

/** The share icon: C-IconButton that shows it waits while the window it asked for is on its way. */
export function ShareIconButton({ onPress, ...button }: ShareIconButtonProps): JSX.Element {
  const { waiting, press } = useSharePress(onPress);
  return <IconButton {...button} icon="share" busy={waiting} onPress={press} />;
}
