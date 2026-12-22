import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { isGetAppCardVisible, markGetAppCardShown, openGetApp } from '../data/registry';
import { subscribeVisit, visitVersion } from '../data/visit-state';

import type { GetAppCardViewModel } from './nudge.types';
import { useQrPopover } from './use-qr-popover';

/** The get-app card of Home's right column. */
export function useGetAppCard(): GetAppCardViewModel {
  useSyncExternalStore(subscribeVisit, visitVersion, visitVersion);
  const { t } = useTranslation('nudges');
  const { state: qr, open } = useQrPopover();
  return {
    show: isGetAppCardVisible(),
    text: t('right_rail.text'),
    buttonLabel: t('button'),
    onPress: () => {
      const target = openGetApp('right_rail', '/');
      if (target?.kind === 'qr') open(target);
    },
    onShown: markGetAppCardShown,
    qr,
  };
}
