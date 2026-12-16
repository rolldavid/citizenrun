import type { ColorToken } from '@/ui/tokens';

import { FIXTURE_CHROME_STRINGS } from './__fixtures__/feed-chrome';
import type { FeedEndProps } from './feed-end';
import type { InteractionPreviewState } from './pressable';

export const STATES = {
  end: { text: FIXTURE_CHROME_STRINGS.caughtUp },
} as const satisfies Readonly<Record<string, FeedEndProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
