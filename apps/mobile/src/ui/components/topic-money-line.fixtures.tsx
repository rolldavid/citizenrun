import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { TopicMoneyLineProps } from './topic-money-line';

// Every person, committee and topic here is invented.
const FOOTER =
  'This line names committees that gave or passed on money. Committees often give to people who already share their views. It does not show why anyone voted as they did.';

const PLAIN = {
  footer: FOOTER,
} as const satisfies Partial<TopicMoneyLineProps>;

export const STATES = {
  // The line leads to the rows it names.
  names: {
    ...PLAIN,
    line: "Committees on this topic's list that gave to Dana Fixture's campaign, or passed on individuals' earmarked contributions to it, in 2025-26: Fixture Committee A PAC, Fixture Committee B Fund. Amounts and filings are in Funding.",
    href: '/c/dana-fixture/funding?cycle=2026&committees=fec%3AC00000001%2Cfec%3AC00000002',
    testID: 'gallery.topic-money-line-names',
  },
  // The rows are not reached from here: the sentence stands as text.
  noLink: {
    ...PLAIN,
    line: "Committees on this topic's list that gave to Dana Fixture's campaign in 2025-26: Fixture Committee A PAC. Amounts and filings are in Funding.",
    href: null,
    testID: 'gallery.topic-money-line-no-link',
  },
} as const satisfies Readonly<Record<string, TopicMoneyLineProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
