import { useMemo } from 'react';

import { useNow } from '@/lib/now';

import type { SealedCtx } from './present-sealed';
import { useSealedT } from './use-sealed-t';

/** What the presenters of private chats take. The zone is the device's own. */
export function useSealedCtx(): SealedCtx {
  const { t, locale } = useSealedT();
  const now = useNow();
  return useMemo(
    () => ({ t, locale, now, zone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    [t, locale, now],
  );
}
