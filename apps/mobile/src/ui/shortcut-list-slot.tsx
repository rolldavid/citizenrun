import { useEffect } from 'react';
import type { JSX } from 'react';

import { onDemand } from '@/lib/on-demand';

import { useBreakpoint } from './shells/use-breakpoint';
import { useShortcutList } from './shortcuts';

// The dialog the list opens in brings everything a dialog is drawn with, so it stays off what the
// app starts with (D-1194).
const hostCode = onDemand(() => import('./shortcut-list-host'));

/** How long until the dialog's code is asked for again where it did not come. */
export const SHORTCUT_LIST_RETRY_MS = 5_000;

/**
 * The shortcut list's place: nothing until `?` is pressed. Its code is made ready in a window as wide
 * as a computer's, and asked for at the press where it is not there yet.
 */
export function ShortcutListSlot(): JSX.Element | null {
  const { entries, close } = useShortcutList();
  const { breakpoint } = useBreakpoint();
  hostCode.useAhead(breakpoint === 'expanded');
  const { parts, failed, retry } = hostCode.useParts(entries !== null);
  useEffect(() => {
    if (!failed || entries === null) return undefined;
    const again = setTimeout(retry, SHORTCUT_LIST_RETRY_MS);
    return () => {
      clearTimeout(again);
    };
  }, [entries, failed, retry]);
  if (entries === null || parts === null) return null;
  return <parts.ShortcutListHost count={entries.length} onClose={close} />;
}
