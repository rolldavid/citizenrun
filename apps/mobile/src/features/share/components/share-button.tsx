import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { useSharesOpen } from '@/lib/shares-open';
import { IconButton } from '@/ui/components/icon-button';
import type { IconButtonProps } from '@/ui/components/icon-button';

import { openShare } from '../view-models/share-store';
import type { ShareTarget } from '../view-models/share-sheet.types';

export type ShareButtonProps = Pick<
  IconButtonProps,
  'variant' | 'size' | 'onFocusChange' | 'testID'
> & {
  target: ShareTarget;
  /** What is shared, for the control's name where a page holds more than one: "Share Dana Okafor". */
  name?: string;
  /** Called as the window opens: a sheet that holds the button closes under it. */
  onOpened?: () => void;
};

/** The share icon of a page, a card or a row: opens the share window on its thing. None while sharing is off. */
export function ShareButton({
  target,
  name,
  onOpened,
  ...button
}: ShareButtonProps): JSX.Element | null {
  const { t } = useTranslation('share');
  return useSharesOpen() ? (
    <IconButton
      {...button}
      icon="share"
      tone="brand"
      label={name === undefined ? t('button') : t('buttonNamed', { name })}
      onPress={() => {
        if (openShare(target)) onOpened?.();
      }}
    />
  ) : null;
}
