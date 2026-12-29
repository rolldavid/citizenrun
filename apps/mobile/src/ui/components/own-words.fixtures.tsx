import type { ColorToken } from '@/ui/tokens';

import type { OwnWordsProps } from './own-words';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

// Every person, page and program here is invented.
const CURRENT = {
  line: "Has said: 'I will keep fixture program A open in every county.' (Tuesday, March 3, 2026).",
  source: { label: 'Read the whole statement', url: 'https://campaign.example.org/priorities' },
  history: null,
} as const satisfies Omit<OwnWordsProps, 'testID'>;

export const STATES = {
  current: { ...CURRENT, testID: 'gallery.own-words-current' },
  // Earlier statements on the topic are one tap away.
  withHistory: {
    ...CURRENT,
    history: { label: 'Earlier statements', onPress: press },
    testID: 'gallery.own-words-with-history',
  },
} as const satisfies Readonly<Record<string, OwnWordsProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
