import type { ColorToken } from '@/ui/tokens';

import type { CommitteeHeaderProps } from './committee-header';
import type { InteractionPreviewState } from './pressable';

// Every committee and every id here is invented.
export const STATES = {
  // The name as filed equals the display name: nothing is drawn for it.
  sameName: {
    name: 'Fixture Committee A PAC',
    asFiled: null,
    fecId: 'C00000001',
    testID: 'gallery.committee-header-same-name',
  },
  asFiled: {
    name: 'Fixture Committee A',
    asFiled: 'As filed: FIXTURE COMMITTEE A POLITICAL ACTION COMMITTEE',
    fecId: 'C00000001',
    testID: 'gallery.committee-header-as-filed',
  },
  // A name of 120 characters wraps and is never cut.
  longName: {
    name: 'Fixture Committee B for the Advancement of Long Committee Names and Other Fixture Purposes of the Fixture States, Co PAC',
    asFiled: null,
    fecId: 'C00000002',
    testID: 'gallery.committee-header-long-name',
  },
} as const satisfies Readonly<Record<string, CommitteeHeaderProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
