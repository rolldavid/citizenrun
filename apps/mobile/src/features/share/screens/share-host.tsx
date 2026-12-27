import { useCallback, useEffect } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { navigateTo } from '@/lib/navigation';
import { onDemand } from '@/lib/on-demand';
import { showToast } from '@/ui/components/toast';

import { SHARE_TEST_IDS } from '../components/share-test-ids';
import { closeShare, openShare, shareWindow, useShareWindow } from '../view-models/share-store';
import type { ShareNews } from '../view-models/use-share-sheet';
import { useWaitingShare } from '../view-models/use-waiting-share';

// Loaded on the first press, so the window and the drawings of its cards stay off every route's
// first load.
const windowCode = onDemand(() => import('./share-window'));

/**
 * The place of the one share window, over whatever page `openShare` was called from. Where its code
 * does not arrive a toast offers the press again, so no press goes unanswered.
 */
export function ShareHost(): JSX.Element | null {
  const { t } = useTranslation(['share', 'common', 'errors']);
  const { opening, open } = useShareWindow();
  const { parts, failed, retry } = windowCode.useParts(open);
  useWaitingShare();

  useEffect(() => {
    if (!failed) return;
    const target = shareWindow().opening?.target;
    closeShare();
    // The next press asks for the code again.
    retry();
    if (target === undefined) return;
    showToast({
      kind: 'error',
      text: t('errors:generic'),
      action: {
        label: t('common:ui.retry'),
        onPress: () => {
          openShare(target);
        },
        testID: SHARE_TEST_IDS.retry,
      },
      testID: SHARE_TEST_IDS.failed,
    });
  }, [failed, retry, t]);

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
      showToast(
        news.kind === 'copied'
          ? { kind: 'success', text: t('common:device.share.copied') }
          : { kind: 'error', text: t('common:device.share.failed') },
      );
    },
    [t],
  );

  return opening === null || parts === null ? null : (
    <parts.ShareWindow key={opening.seq} opening={opening} open={open} onNews={onNews} />
  );
}
