import type { ColorToken } from '@/ui/tokens';

import type { PendingActionRowProps } from './pending-action-row';
import type { InteractionPreviewState } from './pressable';

const OFFICE = {
  kind: 'office',
  title: 'County Treasurer',
  detail: null,
  illustration: 'county-treasurer',
} as const;

export const STATES = {
  run: { action: 'run', subject: OFFICE },
  followOffice: { action: 'follow_office', subject: OFFICE },
  message: {
    action: 'message',
    subject: { kind: 'person', title: 'Dana Okafor', detail: null, image: null },
  },
  discussOffice: {
    action: 'discuss_office',
    subject: { ...OFFICE, detail: 'Wren County, Ohio' },
  },
  discussNoSubject: { action: 'discuss_person', subject: null },
  // The caller knows the action and not yet what it is about.
  noSubject: { action: 'run', subject: null },
  like: { action: 'like_post', subject: null },
  longText: {
    action: 'bookmark_office',
    subject: { ...OFFICE, title: 'Board of Equalization and Assessment Appeals, District 4' },
  },
} as const satisfies Readonly<Record<string, PendingActionRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

// It stands on the page, which it is raised from.
export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
