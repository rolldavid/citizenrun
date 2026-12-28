import { useCallback } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { navigateTo } from '@/lib/navigation';
import type { ShareOpening } from '@/lib/shares-open';
import { showToast } from '@/ui/components/toast';

import { ShareSheet } from '../components/share-sheet';
import { SHARE_TEST_IDS } from '../components/share-test-ids';
import { useShareSheet } from '../view-models/use-share-sheet';
import type { ShareNews } from '../view-models/use-share-sheet';
import { useWaitingShare } from '../view-models/use-waiting-share';

export { readBackWords } from '../view-models/share-store';

export type ShareWindowProps = { opening: ShareOpening; open: boolean };

/** The share window with its view-model, and the toast that says how it ended. */
function ShareWindow({ opening, open }: ShareWindowProps): JSX.Element {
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

/**
 * What the host draws once it is loaded: the window, where something was opened, and what opens a
 * waiting share again. It stays from then on, so it sees the person sign in, leave sign-in or sign out.
 */
export function ShareWindowPlace({
  opening,
  open,
}: {
  opening: ShareOpening | null;
  open: boolean;
}): JSX.Element | null {
  useWaitingShare();
  return opening === null ? null : <ShareWindow key={opening.seq} opening={opening} open={open} />;
}
