import type { ColorToken } from '@/ui/tokens';

import type { FamilyLinesProps } from './family-lines';
import type { OwnWordsProps } from './own-words';
import type { InteractionPreviewState } from './pressable';
import type { RecordTopicProps } from './record-topic';
import type { ReplyBlockProps } from './reply-block';
import type { TopicMoneyLineProps } from './topic-money-line';

const press = (): void => undefined;

// Every person, body, program and committee here is invented.
const NAME = 'Fixture topic A';
const LONG_NAME =
  'Fixture topic of the longest name, on water, roads, transit and the public works of a county';
const REPORT = { label: 'Report a problem', onPress: press };

function family(testID: string): FamilyLinesProps {
  return {
    body: null,
    figure: { text: '7 of 9', share: 7 / 9 },
    lines: [
      'Voted for 7 of 9 contested measures that would expand fixture program A. (2023 to 2026, Fixture Senate)',
      'The Fixture Senate passed 6 of these 9.',
      'Taken together: 7 of 9 votes on the side of fixture program A.',
      'Votes: mostly for fixture program A.',
    ],
    sideRule: {
      index: 2,
      text: 'A vote is on this side when it is for a measure that would expand fixture program A or against a measure that would end fixture program A.',
      label: 'How a vote is placed on this side',
    },
    underReview: false,
    report: REPORT,
    testID,
  };
}

function ownWords(testID: string): OwnWordsProps {
  return {
    line: "Has said: 'We will keep fixture program A open.' (www.example.org, Monday, May 4, 2026).",
    source: { label: 'www.example.org', url: 'https://www.example.org/statements/fixture' },
    checked: 'Checked Friday, October 30, 2026',
    history: { label: 'Earlier statements', onPress: press },
    report: REPORT,
    underReview: null,
    onOpen: press,
    testID,
  };
}

function reply(testID: string): ReplyBlockProps {
  return {
    label: 'Reply from Dana Fixture',
    text: 'I voted to keep fixture program A open, and I would again.',
    updated: 'Updated Monday, October 12, 2026',
    edit: null,
    testID,
  };
}

function moneyLine(testID: string): TopicMoneyLineProps {
  return {
    line: "Committees on this topic's list that gave to Dana Fixture's campaign, or passed on individuals' earmarked contributions to it, in 2025-26: Fixture Committee A PAC, Fixture Committee B Fund. Amounts and filings are in Funding.",
    footer:
      'This line names committees that gave or passed on money. Committees often give to people who already share their views. It does not show why anyone voted as they did.',
    onPress: null,
    href: '/c/dana-fixture/funding?cycle=2026&committees=fec%3AC00000001%2Cfec%3AC00000002',
    list: { label: 'The list for this topic', href: '/how-we-count#topic-topic-a' },
    unchecked: null,
    report: REPORT,
    underReview: false,
    testID,
  };
}

const VOTES = { label: 'See 9 listed votes', href: '/c/dana-fixture/record/topic-a' };

const EMPTY = {
  name: NAME,
  families: [],
  largerBills: [],
  votes: null,
  ownWords: null,
  reply: null,
  addReply: null,
  moneyLine: null,
} as const satisfies Omit<RecordTopicProps, 'testID'>;

/** One state's props, its parts named after the state's own id. */
function state(
  id: string,
  build: (testID: string) => Partial<Omit<RecordTopicProps, 'testID'>>,
): RecordTopicProps {
  const testID = `gallery.record-topic-${id}`;
  return { ...EMPTY, ...build(testID), testID };
}

export const STATES = {
  // A family's counts and the way to the votes they rest on.
  counts: state('counts', (id) => ({ families: [family(`${id}-family-0`)], votes: VOTES })),
  // A body whose votes are listed and not counted: the way to the votes, alone.
  listedOnly: state('listed-only', () => ({ votes: VOTES })),
  quoteOnly: state('quote-only', (id) => ({ ownWords: ownWords(`${id}-quote`) })),
  moneyLineOnly: state('money-line-only', (id) => ({ moneyLine: moneyLine(`${id}-money-line`) })),
  // Every part, in its fixed order; the money line last, after its rule.
  full: state('full', (id) => ({
    families: [family(`${id}-family-0`)],
    largerBills: ['2 larger or mixed bills touch this topic. They are listed, not counted.'],
    votes: VOTES,
    ownWords: ownWords(`${id}-quote`),
    reply: reply(`${id}-reply`),
    moneyLine: moneyLine(`${id}-money-line`),
  })),
  // As the person who owns the profile sees a topic with no reply.
  ownerAdd: state('owner-add', (id) => ({
    families: [family(`${id}-family-0`)],
    votes: VOTES,
    addReply: { label: 'Add a reply', onPress: press },
  })),
  // Two families of measures: each has its own counts, and the topic has none.
  twoFamilies: state('two-families', (id) => ({
    families: [
      family(`${id}-family-0`),
      {
        ...family(`${id}-family-1`),
        body: 'Fixture House',
        figure: { text: '0 of 3', share: 0 },
        lines: [
          'Voted against all 3 contested measures that would expand fixture program A. (2019 to 2022, Fixture House)',
        ],
        sideRule: null,
      },
    ],
    votes: VOTES,
  })),
  // The longest name and a count of hundreds.
  long: state('long', (id) => ({
    name: LONG_NAME,
    families: [
      { ...family(`${id}-family-0`), figure: { text: '1,204 of 1,310', share: 1204 / 1310 } },
    ],
    votes: VOTES,
  })),
} as const satisfies Readonly<Record<string, RecordTopicProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
