import type { ColorToken } from '@/ui/tokens';

import type { CommitteeFactsProps } from './committee-facts';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

const REPORT = { label: 'Report a problem', onPress: press };

// Every committee, organization, amount and quotation here is invented.
export const STATES = {
  // A funder, the committee in an organization's own words, its receipts, and its affiliates. The
  // last fact cannot be reported, and the third is reported through the correction form.
  facts: {
    title: 'Reported facts',
    facts: [
      {
        text: 'Fixture Committee A PAC reported receiving $1,250,000 from Fixture Organization One in 2025-26, 26.6% of its receipts.',
        report: REPORT,
      },
      {
        text: "Fixture Organization One describes Fixture Committee A PAC as 'our affiliated political committee' (fixtureone.example, read Monday, November 2, 2026).",
        report: REPORT,
      },
      {
        text: 'Fixture Committee A PAC reported $4,700,000 in receipts in 2025-26: 12% from individuals, 88% from organizations and committees.',
        report: { label: 'Report a problem with the correction form', href: '/support' },
      },
      {
        text: 'Fixture Committee A PAC and Fixture Committee B report transfers between affiliated committees (FEC).',
        report: null,
      },
    ],
    itemTestID: 'gallery.committee-facts-facts-fact',
    testID: 'gallery.committee-facts-facts',
  },
  // No fact was sent: the block draws nothing.
  empty: {
    title: 'Reported facts',
    facts: [],
    itemTestID: 'gallery.committee-facts-empty-fact',
    testID: 'gallery.committee-facts-empty',
  },
} as const satisfies Readonly<Record<string, CommitteeFactsProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
