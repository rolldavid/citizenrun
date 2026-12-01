import type { ColorToken } from '@/ui/tokens';

import { AVATAR_PHOTO_FIXTURE } from './__fixtures__/avatar-photo';
import type { AvatarStackProps } from './avatar-stack';
import type { InteractionPreviewState } from './pressable';

const DANA = { image: AVATAR_PHOTO_FIXTURE, name: 'Dana Okafor', handle: 'danaokafor' } as const;
const LUIS = { image: null, name: 'Luis Ortega', handle: 'luisortega' } as const;
const CAROL = { image: null, name: 'Carol Wynn', handle: 'carol_wynn' } as const;

export const STATES = {
  two: { people: [DANA, LUIS] },
  // Only the first two are drawn.
  three: { people: [DANA, LUIS, CAROL] },
  one: { people: [DANA] },
  noPhotos: { people: [LUIS, CAROL] },
} as const satisfies Readonly<Record<string, AvatarStackProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
