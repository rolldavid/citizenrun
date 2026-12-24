import type { InteractionPreviewState } from '@/ui/components/pressable';
import type { ColorToken } from '@/ui/tokens';

import type { VisitorBarProps } from './visitor-bar';

export const STATES = {
  default: { onSignUp: () => undefined, onLogIn: () => undefined },
} as const satisfies Readonly<Record<string, VisitorBarProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
