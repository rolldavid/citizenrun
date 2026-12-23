import { useTranslation } from 'react-i18next';

import { useShortcut } from '@/ui/shortcuts';

/**
 * The post's own key: L likes it, or undoes the like, as its like control does. It belongs to the
 * layer it is rendered in, so in the post's dialog it answers while that dialog is on top and waits
 * while a menu or another dialog stands over it. Renders nothing.
 */
export function PostShortcuts({
  onToggleLike,
  enabled,
}: {
  onToggleLike: () => void;
  /** The post is live, shown from the network, and its screen is the one in front. */
  enabled: boolean;
}): null {
  const { t } = useTranslation(['post']);
  useShortcut({ key: 'l', description: t('post:shortcuts.like'), handler: onToggleLike }, enabled);
  return null;
}
