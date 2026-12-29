import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { VoteRowDetailProps } from './vote-row-detail';

const press = (): void => undefined;

// Every measure, body and page here is invented.
const LINKS = [
  {
    id: 'source',
    label: 'Official record',
    url: 'https://clerk.example.org/votes/2026/101',
    href: null,
  },
  {
    id: 'measure',
    label: 'The measure',
    url: null,
    href: '/measures/zz-2025-zz-101-0a1b2c3d',
  },
] as const;
const SHARE = { label: 'Copy link', onPress: press };

const VOTE = {
  open: true,
  onClose: press,
  title: 'ZZ 101',
  links: LINKS,
  share: SHARE,
} as const satisfies Omit<VoteRowDetailProps, 'testID'>;

export const STATES = {
  full: { ...VOTE, testID: 'gallery.vote-row-detail-full' },
} as const satisfies Readonly<Record<string, VoteRowDetailProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
