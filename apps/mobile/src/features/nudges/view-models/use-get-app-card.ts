import { useTranslation } from 'react-i18next';

import { isGetAppCardVisible, markGetAppCardShown, openGetApp } from '../data/registry';

import type { GetAppCardViewModel } from './nudge.types';
import { useQrPopover } from './use-qr-popover';
import { useVisitValue } from './use-visit-value';

/** The get-app card of Home's right column. */
export function useGetAppCard(): GetAppCardViewModel {
  const show = useVisitValue(isGetAppCardVisible);
  const { t } = useTranslation('nudges');
  const { state: qr, open } = useQrPopover();
  return {
    show,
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
