import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { openShare, useShareOffer } from '@/lib/shares-open';
import type { IconButtonProps } from '@/ui/components/icon-button';
import { ShareIconButton } from '@/ui/components/share-icon-button';

import type { ShareTarget } from '../view-models/share-sheet.types';

export type ShareButtonProps = Pick<
  IconButtonProps,
  'variant' | 'size' | 'onFocusChange' | 'testID'
> & {
  target: ShareTarget;
  /** What is shared, for the control's name where a page holds more than one: "Share Dana Okafor". */
  name?: string;
  /** Called once the window stands: a sheet that holds the button closes under it. */
  onStands?: () => void;
};

/** The share icon of a page, a card or a row: opens the share window on its thing. None while sharing is off. */
export function ShareButton({
  target,
  name,
  onStands,
  ...button
}: ShareButtonProps): JSX.Element | null {
  const { t } = useTranslation('share');
  return useShareOffer() ? (
    <ShareIconButton
      {...button}
      tone="brand"
      label={name === undefined ? t('button') : t('buttonNamed', { name })}
      onPress={() => {
        openShare(target);
      }}
      {...(onStands === undefined ? {} : { onStands })}
    />
  ) : null;
}
