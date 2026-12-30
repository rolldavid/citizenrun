import { useCallback } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import type { ShareOpening } from '@/lib/shares-open';
import { showToast } from '@/ui/components/toast';

import { ShareSheet } from '../components/share-sheet';
import { useShareSheet } from '../view-models/use-share-sheet';
import type { ShareNews } from '../view-models/use-share-sheet';

/** The share window with its view-model, and the toast that says how it ended. */
export function ShareWindow({
  opening,
  open,
}: {
  opening: ShareOpening;
  open: boolean;
}): JSX.Element {
  const { t } = useTranslation('common');
  const onNews = useCallback(
    (news: ShareNews): void => {
      showToast(
        news === 'copied'
          ? { kind: 'success', text: t('device.share.copied') }
          : { kind: 'error', text: t('device.share.failed') },
      );
    },
    [t],
  );
  return <ShareSheet vm={useShareSheet(opening, open, onNews)} />;
}
