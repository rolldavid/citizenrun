import { useCallback } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { navigateTo } from '@/lib/navigation';
import { showToast } from '@/ui/components/toast';

import { ShareSheet } from '../components/share-sheet';
import { SHARE_TEST_IDS } from '../components/share-test-ids';
import type { ShareOpening } from '../view-models/share-store';
import { useShareSheet } from '../view-models/use-share-sheet';
import type { ShareNews } from '../view-models/use-share-sheet';

export type ShareWindowProps = { opening: ShareOpening; open: boolean };

/**
 * The share window with its view-model, and the toast that says how it ended. The host loads it,
 * with the cards, on the first press.
 */
export function ShareWindow({ opening, open }: ShareWindowProps): JSX.Element {
  const { t } = useTranslation(['share', 'common']);
  const onNews = useCallback(
    (news: ShareNews): void => {
      if (news.kind === 'shared') {
        showToast({
          kind: 'success',
          text: t('share:done'),
          action: {
            label: t('share:see'),
            onPress: () => {
              navigateTo(`/p/${news.postId}`);
            },
            testID: SHARE_TEST_IDS.see,
          },
          testID: SHARE_TEST_IDS.done,
        });
        return;
      }
      if (news.kind === 'posting') {
        showToast({ kind: 'info', text: t('share:posting'), testID: SHARE_TEST_IDS.done });
        return;
      }
      showToast(
        news.kind === 'copied'
          ? { kind: 'success', text: t('common:device.share.copied') }
          : { kind: 'error', text: t('common:device.share.failed') },
      );
    },
    [t],
  );
  return <ShareSheet vm={useShareSheet(opening, open, onNews)} />;
}
