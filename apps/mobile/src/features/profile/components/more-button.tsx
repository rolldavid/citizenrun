import type { TFunction } from '@citizenrun/shared';
import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';

import { IconButton } from '@/ui/components/icon-button';

export type MoreButtonProps = {
  /** Where the menu and the share menu hang from medium up. On a phone each is a sheet. */
  anchor: RefObject<HostInstance | null>;
  onPress: () => void;
  t: TFunction;
  testID: string;
};

/** The way to a profile's menu, after its buttons: a framed disc as high as they are. */
export function MoreButton({ anchor, onPress, t, testID }: MoreButtonProps): JSX.Element {
  return (
    // The menu's anchor: a view of the button's own size, which a phone keeps in its tree.
    <View ref={anchor} collapsable={false}>
      <IconButton
        icon="more"
        variant="framed"
        label={t('common:ui.more')}
        onPress={onPress}
        testID={testID}
      />
    </View>
  );
}
