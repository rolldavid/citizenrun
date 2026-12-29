import type { ColorToken } from '@/ui/tokens';

import type { OfficialLinkProps } from './official-link';
import type { InteractionPreviewState } from './pressable';

const RULE = {
  href: 'https://law.example.gov/code/12',
  label: 'Read the official eligibility rule',
} as const;

export const STATES = {
  rest: { ...RULE, testID: 'gallery.official-link-rest' },
  hovered: { ...RULE, testID: 'gallery.official-link-hovered' },
  pressed: { ...RULE, testID: 'gallery.official-link-pressed' },
  focused: { ...RULE, testID: 'gallery.official-link-focused' },
} as const satisfies Readonly<Record<string, OfficialLinkProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  hovered: { hovered: true },
  pressed: { pressed: true },
  focused: { focused: true },
};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
