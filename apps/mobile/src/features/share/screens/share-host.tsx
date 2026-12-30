import { loadShareCatalogs } from '@citizenrun/shared';
import { usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { useMe } from '@/features/system';
import { onDemand } from '@/lib/on-demand';
import { useAssumedPresence } from '@/lib/session-state';
import {
  dropAskedShare,
  hideShareWindow,
  openShare,
  setSharesOpen,
  setShareWindowHere,
  useSharesOffered,
  useShareWindow,
} from '@/lib/shares-open';
import { showToast } from '@/ui/components/toast';

// Loaded when a page with a share icon is quiet, or on the press if that comes first, so the window,
// its words and the drawings of its cards stay off every route's first load. It is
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
  const { parts, failed, retry } = windowCode.useParts(open);
  windowCode.useAhead(useSharesOffered());
  // Where the server does not say who is here, the person counts as a visitor.
  const visitor = useAssumedPresence() === 'absent';
  // Anybody with an account may open the window; a visitor's pages keep the device's own ways.
  const { me, unanswered } = useMe();
  // An account that does not answer holds no press back.
  const sharesOpen = visitor ? false : me !== null ? true : unanswered ? false : null;
  useEffect(() => {
    setSharesOpen(sharesOpen);
  }, [sharesOpen]);

  const here = parts !== null;
  useEffect(() => {
    setShareWindowHere(here);
  }, [here]);

  // A press belongs to its page: a window whose code comes after the person has gone on stays away.
  const path = usePathname();
  useEffect(() => dropAskedShare, [path]);
  const pressedOn = useRef<{ seq: number; path: string } | null>(null);
  useEffect(() => {
    if (here || !open || opening === null) return;
    if (pressedOn.current?.seq !== opening.seq) pressedOn.current = { seq: opening.seq, path };
    else if (pressedOn.current.path !== path) hideShareWindow({ forget: false });
  }, [here, open, opening, path]);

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

  if (parts === null || opening === null) return null;
  return <parts.ShareWindow key={opening.seq} opening={opening} open={open} />;
}
