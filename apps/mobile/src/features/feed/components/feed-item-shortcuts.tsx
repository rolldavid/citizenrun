import { useTranslation } from 'react-i18next';

import { useListItemFocus } from '@/ui/components/list';
import { useShortcut } from '@/ui/shortcuts';

export type FeedItemShortcutsProps = {
  /** Enter: exactly what a press on the item's box does; null when the box opens nothing. */
  open: (() => void) | null;
  /** L: the post's like toggle; null for anything but a post. */
  like: (() => void) | null;
  /** B: the office's bookmark toggle; null when no office card is in view. */
  bookmark: (() => void) | null;
  /** False while the feed is shown from the device with no connection: its toggles are off. */
  writesEnabled: boolean;
  /** Whether Home is the screen in front. */
  screenFocused: boolean;
};

function nothing(): void {
  // The key is not registered while its action is null.
}

/**
 * Registers Enter, L and B for the feed item it is rendered inside. Renders nothing. L and B act
 * on the item that has the keyboard focus, on its cell or on anything inside it. Enter is the
 * cell's alone: a focused control inside the cell answers Enter itself. It keeps no state, so a
 * recycled cell carries nothing over.
 */
export function FeedItemShortcuts({
  open,
  like,
  bookmark,
  writesEnabled,
  screenFocused,
}: FeedItemShortcutsProps): null {
  const { t } = useTranslation(['feed']);
  const focus = useListItemFocus();
  useShortcut(
    { key: 'Enter', description: t('feed:shortcuts.open'), handler: open ?? nothing },
    screenFocused && focus === 'self' && open !== null,
  );
  useShortcut(
    { key: 'l', description: t('feed:shortcuts.like'), handler: like ?? nothing },
    screenFocused && focus !== null && like !== null && writesEnabled,
  );
  useShortcut(
    { key: 'b', description: t('feed:shortcuts.bookmark'), handler: bookmark ?? nothing },
    screenFocused && focus !== null && bookmark !== null && writesEnabled,
  );
  return null;
}
