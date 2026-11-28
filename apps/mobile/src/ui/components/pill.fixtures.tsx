import type { ColorToken } from '@/ui/tokens';

import type { PillProps } from './pill';
import type { InteractionPreviewState } from './pressable';

export const STATES = {
  plain: { label: 'Featured' },
  issue: { label: 'Property taxes', issueId: 'property-taxes' },
  icon: { label: '5 days left', icon: 'clock' },
  // An id this build does not know: the neutral tile.
  unknownIssue: { label: 'New issue', issueId: 'not-an-issue' },
  long: { label: 'Water rates and what the district charges for a new connection', icon: 'info' },
} as const satisfies Readonly<Record<string, PillProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

// A pill stands on a gradient surface only: the gallery shows it on the poster ground.
export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {
  plain: 'posterBg',
  issue: 'posterBg',
  icon: 'posterBg',
  unknownIssue: 'posterBg',
  long: 'posterBg',
};
