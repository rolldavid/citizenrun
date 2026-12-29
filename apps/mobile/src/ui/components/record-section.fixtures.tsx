import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import { STATES as COVERAGE } from './record-coverage.fixtures';
import type { RecordSectionProps } from './record-section';
import type { RecordTopicProps } from './record-topic';

// Every person, body, program and committee here is invented.
const MONEY_FOOTER =
  'This line names committees that gave or passed on money. Committees often give to people who already share their views. It does not show why anyone voted as they did.';

const TOPICS_NOTE =
  'Recorded votes we could match to an issue. Each row says which side it counts. Press a row to see every vote.';

const EMPTY_TOPIC = {
  families: [],
  largerBills: [],
  votes: null,
  ownWords: null,
  reply: null,
  addReply: null,
  moneyLine: null,
} as const satisfies Partial<RecordTopicProps>;

/** A topic with one family of counted votes, named by a body where `body` is set. */
function countedTopic(
  id: string,
  letter: 'A' | 'B',
  body: string | null,
  category: 'for' | 'against',
): RecordTopicProps {
  const program = `fixture program ${letter}`;
  const house = body ?? 'Fixture Senate';
  const [k, j] = category === 'for' ? [7, 6] : [2, 6];
  return {
    ...EMPTY_TOPIC,
    name: `Fixture topic ${letter}`,
    families: [
      {
        body,
        figure: { text: `${String(k)} of 9`, share: k / 9 },
        lines: [
          `Voted for ${String(k)} of 9 contested measures that would expand ${program}. (2023 to 2026, ${house})`,
          `The ${house} passed ${String(j)} of these 9.`,
          `Taken together: ${String(k)} of 9 votes on the side of ${program}.`,
          `Votes: mostly ${category} ${program}.`,
        ],
        sideRule: {
          index: 2,
          text: `A vote is on this side when it is for a measure that would expand ${program} or against a measure that would end ${program}.`,
          label: 'How a vote is placed on this side',
        },
        testID: `${id}-family-0`,
      },
    ],
    votes: {
      label: 'See 9 listed votes',
      href: `/c/dana-fixture/record/topic-${letter.toLowerCase()}`,
    },
    testID: id,
  };
}

/** A topic of a body whose votes are listed and not counted. */
function listedTopic(id: string, letter: 'A' | 'B', count: number): RecordTopicProps {
  return {
    ...EMPTY_TOPIC,
    name: `Fixture topic ${letter}`,
    votes: {
      label: `See ${String(count)} listed votes`,
      href: `/c/dana-fixture/record/topic-${letter.toLowerCase()}`,
    },
    testID: id,
  };
}

function frame(
  slug: string,
): Pick<
  RecordSectionProps,
  'title' | 'coverage' | 'ownerReply' | 'partTestIDs' | 'headingLevel' | 'testID'
> {
  const testID = `gallery.record-section-${slug}`;
  return {
    title: 'Record',
    coverage: null,
    ownerReply: null,
    partTestIDs: {
      note: `${testID}-note`,
      otherTopic: `${testID}-other-topic`,
      composition: `${testID}-composition`,
    },
    headingLevel: 2,
    testID,
  };
}

const HOUSE_LINE = 'A member from 2019 to 2022 (Fixture House).';
const SENATE_COMPOSITION =
  'Of the 40 measures counted in the Fixture Senate since 2023, 18 were backed by most Republicans and opposed by most Democrats, 15 the reverse, and 7 had majorities of both.';
const PRIOR_TOPIC = countedTopic(
  'gallery.record-section-prior-office-topic-0',
  'A',
  'Fixture Senate',
  'for',
);

export const STATES = {
  // A body whose votes are counted: the summary, what the counted votes are made
  // of, and two topics whose categories read both ways in the same type.
  directed: {
    ...frame('directed'),
    bodies: [
      {
        id: 'zz-senate',
        name: null,
        lines: [],
        summary: {
          lead: '18 votes counted by topic, of 640 recorded votes cast since 2023 (Fixture Senate).',
          topics: [
            'Fixture topic A: 7 of 9 votes on the side of fixture program A.',
            'Fixture topic B: 2 of 9 votes on the side of fixture program B.',
          ],
          more: null,
          testID: 'gallery.record-section-directed-summary',
        },
        composition: [SENATE_COMPOSITION],
      },
    ],
    topicsNote: TOPICS_NOTE,
    topics: [
      countedTopic('gallery.record-section-directed-topic-0', 'A', null, 'for'),
      countedTopic('gallery.record-section-directed-topic-1', 'B', null, 'against'),
    ],
    note: null,
  },
  // A body whose votes are listed: no family line, no summary and nothing of what was counted.
  listed: {
    ...frame('listed'),
    bodies: [{ id: 'zz-house', name: null, lines: [], summary: null, composition: null }],
    topicsNote: null,
    topics: [
      listedTopic('gallery.record-section-listed-topic-0', 'A', 4),
      listedTopic('gallery.record-section-listed-topic-1', 'B', 2),
    ],
    note: null,
  },
  // A person with no covered office: the one line, then the topics that hold a quote or a money line.
  fixedState: {
    ...frame('fixed-state'),
    coverage: {
      text: 'No votes in an office we cover.',
      link: null,
      testID: 'gallery.record-section-fixed-state-coverage',
    },
    bodies: [],
    topicsNote: null,
    topics: [
      {
        ...EMPTY_TOPIC,
        name: 'Fixture topic A',
        ownWords: {
          line: "Has said: 'We will keep fixture program A open.' (Monday, May 4, 2026).",
          source: {
            label: 'Read the whole statement',
            url: 'https://www.example.org/statements/fixture',
          },
          history: null,
          testID: 'gallery.record-section-fixed-state-topic-0-quote',
        },
        testID: 'gallery.record-section-fixed-state-topic-0',
      },
      {
        ...EMPTY_TOPIC,
        name: 'Fixture topic B',
        moneyLine: {
          line: "Committees on this topic's list that gave to Lee Fixture's campaign, or passed on individuals' earmarked contributions to it, in 2025-26: Fixture Committee C Action Fund. Amounts and filings are in Funding.",
          footer: MONEY_FOOTER,
          href: '/c/lee-fixture/funding?cycle=2026&committees=fec%3AC00000003',
          testID: 'gallery.record-section-fixed-state-topic-1-money-line',
        },
        testID: 'gallery.record-section-fixed-state-topic-1',
      },
    ],
    note: null,
  },
  // Two bodies: each is named, and each family says which body its lines are from.
  twoBodies: {
    ...frame('two-bodies'),
    bodies: [
      {
        id: 'zz-senate',
        name: 'Fixture Senate',
        lines: [],
        summary: {
          lead: '9 votes counted by topic, of 640 recorded votes cast since 2023 (Fixture Senate).',
          topics: ['Fixture topic A: 7 of 9 votes on the side of fixture program A.'],
          more: null,
          testID: 'gallery.record-section-two-bodies-summary',
        },
        composition: null,
      },
      {
        id: 'zz-house',
        name: 'Fixture House',
        lines: [HOUSE_LINE],
        summary: null,
        composition: null,
      },
    ],
    topicsNote: TOPICS_NOTE,
    topics: [
      countedTopic('gallery.record-section-two-bodies-topic-0', 'A', 'Fixture Senate', 'for'),
    ],
    note: null,
  },
  priorOffice: {
    ...frame('prior-office'),
    bodies: [
      {
        id: 'zz-senate',
        name: 'Fixture Senate',
        lines: [],
        summary: {
          lead: '9 votes counted by topic, of 640 recorded votes cast since 2023 (Fixture Senate).',
          topics: ['Fixture topic A: 7 of 9 votes on the side of fixture program A.'],
          more: null,
          testID: 'gallery.record-section-prior-office-summary',
        },
        composition: [SENATE_COMPOSITION],
      },
      {
        id: 'zz-house',
        name: 'Fixture House',
        lines: [HOUSE_LINE],
        summary: null,
        composition: [
          'Of the 31 measures counted in the Fixture House since 2019, 12 were backed by most Republicans and opposed by most Democrats, 14 the reverse, and 5 had majorities of both.',
        ],
      },
    ],
    topicsNote: TOPICS_NOTE,
    topics: [
      {
        ...PRIOR_TOPIC,
        families: [
          ...PRIOR_TOPIC.families,
          {
            body: 'Fixture House',
            figure: { text: '4 of 5', share: 0.8 },
            lines: [
              'As a Fixture House member (2019 to 2022): voted for 4 of 5 contested measures that would expand fixture program A.',
            ],
            sideRule: null,
            testID: `${PRIOR_TOPIC.testID}-family-1`,
          },
        ],
        votes: { label: 'See 14 listed votes', href: '/c/dana-fixture/record/topic-a' },
      },
    ],
    note: null,
  },
  documentsOnly: {
    ...frame('documents-only'),
    coverage: {
      ...COVERAGE.documentsOnly,
      testID: 'gallery.record-section-documents-only-coverage',
    },
    bodies: [],
    topicsNote: null,
    topics: [],
    note: null,
  },
} as const satisfies Readonly<Record<string, RecordSectionProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
