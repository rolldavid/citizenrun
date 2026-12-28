import { loadShareCatalogs } from '@citizenrun/shared';
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { useMe } from '@/features/system';
import { onDemand } from '@/lib/on-demand';
import { useSessionPresence } from '@/lib/session-state';
import {
  hideShareWindow,
  openShare,
  setSharesOpen,
  shareWaits,
  useSharesOffered,
  useShareWindow,
} from '@/lib/shares-open';
import { showToast } from '@/ui/components/toast';

// Loaded when a page with a share icon is quiet, or on the press if that comes first, so the window,
// its words, the drawings of its cards and what it remembers stay off every route's first load. It is
// drawn once all of them are here, so it never shows a key for a word.
const windowCode = onDemand(async () => {
  const { loadShareWindow } = await import('./share-window-loader');
  const [parts] = await Promise.all([loadShareWindow(), loadShareCatalogs()]);
  return parts;
});

/**
 * The place of the one share window, over whatever page `openShare` was called from. Where its code
 * does not arrive a toast offers the press again, so no press goes unanswered.
 */
export function ShareHost(): JSX.Element | null {
  const { t } = useTranslation(['common', 'errors']);
  const { opening, open } = useShareWindow();
  // A share the visit's store kept through a reload is opened again by the code of the window.
  // Where it does not arrive nothing is said: nobody pressed, and the next press asks again.
  const [resumes, setResumes] = useState(false);
  useEffect(() => {
    if (!shareWaits()) return;
    windowCode.load().then(
      () => {
        setResumes(true);
      },
      () => undefined,
    );
  }, []);
  const { parts, failed, retry } = windowCode.useParts(open || resumes);
  windowCode.useAhead(useSharesOffered());
  const visitor = useSessionPresence() === 'absent';
  const sharesOpen = useMe().me?.flags.sharesOpen.enabled ?? (visitor ? false : null);
  useEffect(() => {
    setSharesOpen(sharesOpen);
  }, [sharesOpen]);

  useEffect(() => {
    if (!failed || !open || opening === null) return;
    const { target } = opening;
    hideShareWindow({ forget: false });
    // The next press asks for the code again.
    retry();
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
  }, [failed, open, opening, retry, t]);

  return parts === null ? null : <parts.ShareWindowPlace opening={opening} open={open} />;
}
