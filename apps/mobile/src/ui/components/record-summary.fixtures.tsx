import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { RecordSummaryProps } from './record-summary';

// Every body and every topic here is invented.
const LEAD =
  '12 votes counted under our rules, of 640 recorded votes cast since 2023 (Fixture Senate).';
const TOPIC_A = 'Fixture topic A: 0 of 9 votes on the side of fixture program A.';
const TOPIC_B = 'Fixture topic B: 2 of 3 votes on the side of fixture program B.';
const TOPIC_C = 'Fixture topic C: 5 of 6 votes on the side of fixture program C.';

export const STATES = {
  leadOnly: { lead: LEAD, topics: [], more: null, testID: 'gallery.record-summary-lead-only' },
  threeTopics: {
    lead: LEAD,
    topics: [TOPIC_A, TOPIC_B, TOPIC_C],
    more: null,
    testID: 'gallery.record-summary-three-topics',
  },
  withMore: {
    lead: LEAD,
    topics: [TOPIC_A],
    more: '2 more topics have votes listed and too few counted.',
    testID: 'gallery.record-summary-with-more',
  },
} as const satisfies Readonly<Record<string, RecordSummaryProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
