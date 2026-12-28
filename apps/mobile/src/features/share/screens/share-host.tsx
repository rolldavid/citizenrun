import { loadShareCatalogs } from '@citizenrun/shared';
import { useEffect } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { useMe } from '@/features/system';
import { onDemand } from '@/lib/on-demand';
import { useSessionPresence } from '@/lib/session-state';
import { setSharesOpen } from '@/lib/shares-open';
import { showToast } from '@/ui/components/toast';

import { closeShare, openShare, shareWindow, useShareWindow } from '../view-models/share-store';
import { useWaitingShare } from '../view-models/use-waiting-share';

// Loaded on the first press, so the window, its words and the drawings of its cards stay off every
// route's first load. It is drawn once all of them are here, so it never shows a key for a word.
const windowCode = onDemand(async () => {
  const [parts] = await Promise.all([import('./share-window'), loadShareCatalogs()]);
  return parts;
});

/**
 * The place of the one share window, over whatever page `openShare` was called from. Where its code
 * does not arrive a toast offers the press again, so no press goes unanswered.
 */
export function ShareHost(): JSX.Element | null {
  const { t } = useTranslation(['common', 'errors']);
  const { opening, open } = useShareWindow();
  const { parts, failed, retry } = windowCode.useParts(open);
  const visitor = useSessionPresence() === 'absent';
  const sharesOpen = useMe().me?.flags.sharesOpen.enabled ?? (visitor ? false : null);
  // Told to the pages before a waiting share is opened again.
  useEffect(() => {
    setSharesOpen(sharesOpen);
  }, [sharesOpen]);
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
        testID: 'share.failed-retry',
      },
      testID: 'share.failed',
    });
  }, [failed, retry, t]);

  return opening === null || parts === null ? null : (
    <parts.ShareWindow key={opening.seq} opening={opening} open={open} />
  );
}
