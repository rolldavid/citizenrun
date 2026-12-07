import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { SwipeRowProps } from './swipe-row';

const press = (): void => undefined;

/** One item of a review queue: what was reported, how often and when. */
function queueRow(testID: string): SwipeRowProps['row'] {
  return {
    title: 'Post by @renee.castillo',
    subtitle: '3 reports · 2 h',
    trailing: { kind: 'chevron' },
    href: '/dev/gallery',
    testID,
  };
}

const REMOVE = { id: 'remove', label: 'Remove', emphasis: 'primary', onSelect: press } as const;
const DISMISS = {
  id: 'dismiss',
  label: 'Dismiss',
  emphasis: 'secondary',
  onSelect: press,
} as const;

export const STATES = {
  queueItem: {
    row: queueRow('gallery.swipe-row-queue-item-open'),
    actions: [REMOVE, DISMISS],
    testID: 'gallery.swipe-row-queue-item',
  },
  oneAction: {
    row: {
      ...queueRow('gallery.swipe-row-one-action-open'),
      title: 'Photo by @dana.okafor',
      subtitle: 'Held by the photo check · 40 min',
    },
    actions: [{ id: 'release', label: 'Release', emphasis: 'primary', onSelect: press }],
    testID: 'gallery.swipe-row-one-action',
  },
  // A screen names the ids of its own action blocks.
  registryIds: {
    row: queueRow('gallery.swipe-row-registry-ids-open'),
    actions: [REMOVE, DISMISS],
    partTestIDs: {
      remove: 'gallery.admin-action-remove',
      dismiss: 'gallery.admin-action-dismiss',
    },
    testID: 'gallery.swipe-row-registry-ids',
  },
} as const satisfies Readonly<Record<string, SwipeRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
