import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { RecordFootersProps } from './record-footers';

const LINES = [
  'Only votes in the public record appear. Many decisions are made by voice vote or consent.',
  'Recorded votes are one part of a record. Committee work, negotiation and constituent service are not shown.',
];
const LINKS = [
  { label: 'How votes are selected and counted', href: '/how-we-count#record' },
  { label: 'Which bodies are covered', href: '/how-we-count#coverage' },
];

export const STATES = {
  twoFooters: {
    lines: LINES,
    links: LINKS,
    note: null,
    testID: 'gallery.record-footers-two-footers',
  },
  withNote: {
    lines: LINES,
    links: LINKS,
    note: 'Some lines need a newer version of the app.',
    testID: 'gallery.record-footers-with-note',
  },
  // A section with no body shown: the two links stand alone.
  linksOnly: { lines: [], links: LINKS, note: null, testID: 'gallery.record-footers-links-only' },
} as const satisfies Readonly<Record<string, RecordFootersProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
