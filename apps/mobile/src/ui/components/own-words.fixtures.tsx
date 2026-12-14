import type { ColorToken } from '@/ui/tokens';

import type { OwnWordsProps } from './own-words';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;
const follow = (): void => undefined;

// Every person, page and program here is invented.
const CURRENT = {
  line: "Has said: 'I will keep fixture program A open in every county.' (campaign.example.org, Tuesday, March 3, 2026).",
  source: { label: 'campaign.example.org', url: 'https://campaign.example.org/priorities' },
  checked: 'Checked Friday, November 27, 2026',
  history: null,
  report: { label: 'Report a problem', onPress: press },
  underReview: null,
  onOpen: follow,
} as const satisfies Omit<OwnWordsProps, 'testID'>;

export const STATES = {
  current: { ...CURRENT, testID: 'gallery.own-words-current' },
  // Earlier statements on the topic are one tap away.
  withHistory: {
    ...CURRENT,
    history: { label: 'Earlier statements', onPress: press },
    testID: 'gallery.own-words-with-history',
  },
  // A held quote: the notice in place of the words and their source; the controls stay.
  underReview: {
    ...CURRENT,
    line: null,
    source: null,
    history: { label: 'Earlier statements', onPress: press },
    underReview: 'Under review',
    testID: 'gallery.own-words-under-review',
  },
  // A reader with no session: the report control is a link to the correction form.
  loggedOut: {
    ...CURRENT,
    report: { label: 'Report a problem with the correction form', href: '/support' },
    testID: 'gallery.own-words-logged-out',
  },
} as const satisfies Readonly<Record<string, OwnWordsProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
