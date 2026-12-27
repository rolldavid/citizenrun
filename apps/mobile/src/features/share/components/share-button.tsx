import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { IconButton } from '@/ui/components/icon-button';
import type { IconButtonProps } from '@/ui/components/icon-button';

import { openShare } from '../view-models/share-store';
import { useSharesOpen } from '../view-models/use-shares-open';
import type { ShareTarget } from '../view-models/share-sheet.types';

export type ShareButtonProps = Pick<IconButtonProps, 'variant' | 'size' | 'onFocusChange'> & {
  target: ShareTarget;
  /** What is shared, for the control's name where a page holds more than one: "Share Dana Okafor". */
  name?: string;
  testID: string;
};

/** The share icon of a page, a card or a row: opens the share window on its thing. None while sharing is off. */
export function ShareButton({ target, name, ...button }: ShareButtonProps): JSX.Element | null {
  const { t } = useTranslation('share');
  return useSharesOpen() ? (
    <IconButton
      {...button}
      icon="share"
      label={name === undefined ? t('button') : t('buttonNamed', { name })}
      onPress={() => {
        openShare(target);
      }}
    />
  ) : null;
}
