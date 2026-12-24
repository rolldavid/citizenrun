import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { StatRowProps } from './stat-row';

const press = (): void => undefined;

export const STATES = {
  three: {
    stats: [
      { id: 'posts', count: '4', word: 'posts', text: '4 posts' },
      {
        id: 'followers',
        count: '31',
        word: 'followers',
        text: '31 followers',
        href: '/u/renee.castillo/followers',
      },
      {
        id: 'following',
        count: '58',
        word: 'following',
        text: '58 following',
        href: '/u/renee.castillo/following',
      },
    ],
    testID: 'gallery.stat-row-three',
  },
  // With no session the counts are read and lead nowhere.
  loggedOut: {
    stats: [
      { id: 'posts', count: '4', word: 'posts', text: '4 posts' },
      { id: 'followers', count: '31', word: 'followers', text: '31 followers' },
      { id: 'following', count: '58', word: 'following', text: '58 following' },
    ],
    testID: 'gallery.stat-row-logged-out',
  },
  // Counts that open a list over the page are buttons.
  withPress: {
    stats: [
      { id: 'posts', count: '4', word: 'posts', text: '4 posts' },
      { id: 'followers', count: '31', word: 'followers', text: '31 followers', onPress: press },
      { id: 'following', count: '58', word: 'following', text: '58 following', onPress: press },
    ],
    testID: 'gallery.stat-row-with-press',
  },
  one: {
    stats: [{ id: 'posts', count: '1', word: 'post', text: '1 post' }],
    testID: 'gallery.stat-row-one',
  },
  large: {
    stats: [
      { id: 'posts', count: '1,208', word: 'posts', text: '1,208 posts' },
      {
        id: 'followers',
        count: '12,400',
        word: 'followers',
        text: '12,400 followers',
        href: '/u/renee.castillo/followers',
      },
      {
        id: 'following',
        count: '2,317',
        word: 'following',
        text: '2,317 following',
        href: '/u/renee.castillo/following',
      },
    ],
    testID: 'gallery.stat-row-large',
  },
  // A screen names the ids of its own counts.
  registryIds: {
    stats: [
      { id: 'posts', count: '4', word: 'posts', text: '4 posts' },
      {
        id: 'followers',
        count: '31',
        word: 'followers',
        text: '31 followers',
        href: '/u/renee.castillo/followers',
      },
      {
        id: 'following',
        count: '58',
        word: 'following',
        text: '58 following',
        href: '/u/renee.castillo/following',
      },
    ],
    partTestIDs: { followers: 'gallery.profile-followers', following: 'gallery.profile-following' },
    testID: 'gallery.stat-row-registry-ids',
  },
} as const satisfies Readonly<Record<string, StatRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
