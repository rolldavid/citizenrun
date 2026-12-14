import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { TopicMoneyLineProps } from './topic-money-line';

const press = (): void => undefined;

// Every person, committee and topic here is invented.
const FOOTER =
  'This line names committees that gave or passed on money. Committees often give to people who already share their views. It does not show why anyone voted as they did.';
const LIST = { label: 'The list for this topic', href: '/how-we-count#topic-topic-a' };
const REPORT = { label: 'Report a problem', onPress: press };
const NONE_LINE =
  "No committee on this topic's list gave $200 or more to Dana Fixture's campaign, or passed on $200 or more in earmarked contributions to it, in 2025-26. Read from 14 committees' reports through Wednesday, September 30, 2026.";

const PLAIN = {
  footer: FOOTER,
  onPress: null,
  href: null,
  list: null,
  unchecked: null,
  report: null,
  underReview: false,
} as const satisfies Partial<TopicMoneyLineProps>;

export const STATES = {
  // The line leads to the rows it names; the topic's list is a control of its own.
  names: {
    ...PLAIN,
    line: "Committees on this topic's list that gave to Dana Fixture's campaign, or passed on individuals' earmarked contributions to it, in 2025-26: Fixture Committee A PAC, Fixture Committee B Fund. Amounts and filings are in Funding.",
    href: '/c/dana-fixture/funding?cycle=2026&committees=fec%3AC00000001%2Cfec%3AC00000002',
    list: LIST,
    report: REPORT,
    testID: 'gallery.topic-money-line-names',
  },
  // The line itself leads to the list.
  none: {
    ...PLAIN,
    line: `${NONE_LINE} See the list.`,
    href: LIST.href,
    report: REPORT,
    testID: 'gallery.topic-money-line-none',
  },
  // The committees that could not be checked are named behind the line's press.
  noneUnchecked: {
    ...PLAIN,
    line: `${NONE_LINE} 4 could not be checked. See the list.`,
    unchecked: {
      title: 'Could not be checked yet',
      names: [
        'Fixture Committee A PAC',
        'Fixture Committee B Fund',
        'Fixture Committee C Action Fund',
        'Fixture Committee D Fund',
      ],
      list: LIST,
    },
    report: REPORT,
    testID: 'gallery.topic-money-line-none-unchecked',
  },
  underReview: {
    ...PLAIN,
    line: 'Under review',
    underReview: true,
    testID: 'gallery.topic-money-line-under-review',
  },
  noLink: {
    ...PLAIN,
    line: "No campaign committee is linked to Dana Fixture in FEC records for 2025-26, so this can't be checked.",
    testID: 'gallery.topic-money-line-no-link',
  },
  windowGap: {
    ...PLAIN,
    line: 'Money from 2021-22, when this seat was last elected, is not loaded yet.',
    testID: 'gallery.topic-money-line-window-gap',
  },
  racePending: {
    ...PLAIN,
    line: 'Funding for the candidates in this race is not matched yet.',
    testID: 'gallery.topic-money-line-race-pending',
  },
} as const satisfies Readonly<Record<string, TopicMoneyLineProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
