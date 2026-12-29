import { SOURCE_URL_MAX, parseSafeUrl } from '@citizenrun/shared';
import type {
  AttendancePeriod,
  CommitteeSeatView,
  ExecutiveActionRow,
  FamilyClaim,
  PersonDocument,
  PersonDocuments,
  PersonExecutive,
  PersonQuote,
  PersonRecord,
  PersonReply,
  PersonService,
  RecordBodyView,
  RecordTopic,
  RecordVoteRow,
} from '@citizenrun/shared';
import { topicLineToRendered } from '@citizenrun/shared/funding';
import type { TFunction } from 'i18next';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { FamilyLinesProps } from '@/ui/components/family-lines';
import type { OwnWordsProps } from '@/ui/components/own-words';
import type { PartyTalliesProps } from '@/ui/components/party-tallies';
import type { RecordSectionProps } from '@/ui/components/record-section';
import type { RecordSummaryProps } from '@/ui/components/record-summary';
import type { RecordTopicProps } from '@/ui/components/record-topic';
import type { ReplyBlockProps } from '@/ui/components/reply-block';
import type { TopicMoneyLineProps } from '@/ui/components/topic-money-line';
import type { VoteRowProps } from '@/ui/components/vote-row';
import type { VoteRowDetailProps } from '@/ui/components/vote-row-detail';

import { presentLine, presentLines } from './present-line';
import { RECORD_SECTION_TEST_IDS } from './record-section-ids';

/** The translate function these presenters read the record catalog with; the app's own `t` is one. */
export type RecordT = TFunction<readonly ['common', 'record']>;

/** What these presenters read of a roll call. A vote row and a measure's roll call are each one. */
export type RollCallShape = Pick<
  RecordVoteRow,
  | 'plainWords'
  | 'tallyBasis'
  | 'tallies'
  | 'partyTallies'
  | 'result'
  | 'contest'
  | 'textChanged'
  | 'counted'
  | 'notCountedReason'
  | 'links'
>;

/** What a roll call says of itself, whoever's vote stands on it. */
export type RollCallWords = {
  plainWords: string | null;
  /** Null where the roll call has no result. */
  tally: string | null;
  partyTallies: PartyTalliesProps | null;
  markers: string[];
  /** Said of a vote that stands outside the count; null for one inside it. */
  outsideCount: string | null;
  /** The official page of the roll call; null where none is sent. */
  link: string | null;
  /** The lines this build had no words for. */
  dropped: number;
};

/** The line sent in place of a held item. The item is left out, and nothing is said of it. */
const UNDER_REVIEW = 'record.under_review';
const SIDE_LINE = 'record.side_line';
const ALL_FOR = 'record.all_for';
const ALL_AGAINST = 'record.all_against';
/** The lines that say how many of one direction's measures a person voted for. */
const DIRECTION_LINES: readonly RenderedLine['template'][] = [
  'record.direction_line',
  'record.prior_office',
  ALL_FOR,
  ALL_AGAINST,
];

/** The ids of the detail's links. */
const SOURCE_ID = 'source';
const MEASURE_ID = 'measure';

/** The lines that say what the page holds and not what the person did: they are left out. */
const PAGE_LINES: ReadonlySet<RenderedLine['template']> = new Set([
  'record.as_of',
  'record.member_incomplete',
  'record.no_covered_office',
]);

/** Why a vote stands outside the count, where the reason is the vote's own and not ours (D-1175). */
const OWN_REASONS: ReadonlySet<NonNullable<RecordVoteRow['notCountedReason']>> = new Set([
  'motion_kind',
  'not_deciding',
  'two_deciding_kinds',
  'not_contested',
  'mixed',
  'text_changed',
  'non_binding',
]);

/** The length of a calendar date at the start of an instant. */
const DATE_LENGTH = 'YYYY-MM-DD'.length;

/**
 * The parts of a row that describe the roll call itself. The only lines filled here are those
 * tied one to one to a field: the tally and result, one segment per party in the order sent, the
 * lopsided marker and the changed-text marker, in that order. A roll call with no result has no
 * tally line. A roll call worked out from its result gives the
 * result alone: its counts are ours, and so is a margin read from them (D-1138). The counts of those
 * present and of those not voting are never printed.
 */
export function presentRollCall(roll: RollCallShape, t: RecordT): RollCallWords {
  let dropped = 0;
  const said = (line: RenderedLine): string | null => {
    const text = presentLine(line, t);
    if (text === null) {
      dropped += 1;
    }
    return text;
  };

  const plainWords = roll.plainWords === null ? null : said(roll.plainWords);
  const countsRecorded = roll.tallyBasis !== 'tally_derived';
  const tally =
    roll.result === null
      ? null
      : !countsRecorded
        ? // The result is often the minutes' own sentence, with its full stop.
          t('record:ui.vote.resultOnly', { result: roll.result.replace(/\.$/u, '') })
        : said({
            template: 'record.tally_result',
            values: { yes: roll.tallies.yes, no: roll.tallies.no, result: roll.result },
          });
  const segments =
    roll.partyTallies === null || !countsRecorded
      ? []
      : roll.partyTallies.flatMap((entry) => {
          const text = said({
            template: 'record.party_tallies',
            values: { party: entry.party, yes: entry.yes, no: entry.no },
          });
          return text === null ? [] : [text];
        });
  const markers: string[] = [];
  if (roll.contest === 'lopsided' && countsRecorded) {
    const text = said({ template: 'record.lopsided', values: {} });
    if (text !== null) {
      markers.push(text);
    }
  }
  if (roll.textChanged) {
    const text = said({ template: 'record.text_changed', values: {} });
    if (text !== null) {
      markers.push(text);
    }
  }
  const outsideCount =
    roll.counted === false && roll.notCountedReason !== null
      ? OWN_REASONS.has(roll.notCountedReason)
        ? t(`record:ui.notCounted.${roll.notCountedReason}`)
        : t('record:ui.vote.outsideCount')
      : null;
  const official = roll.links.find((link) => link.kind === 'roll_call');

  return {
    plainWords,
    tally,
    partyTallies: segments.length === 0 ? null : { text: segments.join('; ') },
    markers,
    outsideCount,
    link: official?.url ?? null,
    dropped,
  };
}

/**
 * A vote row's props; null for a held vote, which is not drawn. Every option has its words, so not
 * voting is shown as recorded. Where the server sends no effect, none is drawn: the stage of a body
 * is never tested here. `dropped` counts the lines this build had no words for.
 */
export function presentVoteRow(
  row: RecordVoteRow,
  t: RecordT,
  bind: { onOpenMore: () => void; focused: boolean; testID: string },
): { props: VoteRowProps | null; dropped: number } {
  if (row.option === null) {
    return { props: null, dropped: 0 };
  }
  const roll = presentRollCall(row, t);
  let { dropped } = roll;

  if (row.localLine !== null) {
    const marker = presentLine(row.localLine, t);
    if (marker === null) {
      dropped += 1;
    } else {
      roll.markers.push(marker);
    }
  }

  // A held measure keeps the vote on it and loses what its label said.
  const label = row.underReview ? null : row.label;
  let effect: string | null = null;
  if (label !== null && label.effect !== null) {
    effect = presentLine(label.effect, t);
    if (effect === null) {
      dropped += 1;
    }
  }

  // The last line is named by the words it shows, so its spoken name holds its visible label.
  const more = t('record:ui.vote.more');

  return {
    props: {
      measure: t('record:ui.vote.measure', {
        identifier: row.measure.identifier,
        title: row.measure.title,
      }),
      meta: t('record:ui.vote.meta', { date: row.date, body: row.bodyName }),
      motion: t('record:ui.vote.motion', { motion: row.motion }),
      plainWords: roll.plainWords,
      // A vote the record does not name never reads as one it names (D-1138).
      vote:
        row.voteBasis === 'tally_derived'
          ? t(`record:ui.optionWorkedOut.${row.option}`)
          : t(`record:ui.option.${row.option}`),
      tally: roll.tally,
      partyTallies: roll.partyTallies,
      markers: roll.markers,
      effect,
      outsideCount: row.underReview ? null : roll.outsideCount,
      provisionQuote:
        row.group === 'larger' && label !== null
          ? t('record:ui.measure.quoted', { title: label.quote })
          : null,
      receipt: { label: more, accessibilityLabel: more, onPress: bind.onOpenMore },
      focused: bind.focused,
      testID: bind.testID,
    },
    dropped,
  };
}

/** What stands behind a vote row: the official page of the roll call, the measure's page and the share. */
export function presentVoteRowDetail(
  row: RecordVoteRow,
  t: RecordT,
  bind: {
    open: boolean;
    onClose: () => void;
    measureHref: string;
    share: VoteRowDetailProps['share'];
    testID: string;
  },
): VoteRowDetailProps {
  const official = row.links.find((link) => link.kind === 'roll_call');
  return {
    open: bind.open,
    onClose: bind.onClose,
    title: row.measure.identifier,
    links: [
      ...(official === undefined
        ? []
        : [{ id: SOURCE_ID, label: t('record:ui.vote.official'), url: official.url, href: null }]),
      {
        id: MEASURE_ID,
        label: t('record:ui.vote.measurePage'),
        url: null,
        href: bind.measureHref,
      },
    ],
    share: bind.share,
    testID: bind.testID,
  };
}

/** How many of how many, as one line states it; null for a line that states no such count. */
function countsOf(line: RenderedLine): { k: number; count: number } | null {
  const { count } = line.values;
  const said =
    line.template === SIDE_LINE
      ? line.values.k
      : line.template === ALL_FOR
        ? count
        : line.template === ALL_AGAINST
          ? 0
          : line.values.x;
  return typeof said === 'number' && typeof count === 'number' && said >= 0 && count >= said
    ? { k: said, count }
    : null;
}

/**
 * The counts a family leads with: those of its "taken together" line, else those of its one
 * direction. Two directions with no line that joins them have no one count, and none is made.
 */
function figureOf(lines: readonly RenderedLine[], t: RecordT): FamilyLinesProps['figure'] {
  const side = lines.find((line) => line.template === SIDE_LINE);
  const directions = lines.filter((line) => DIRECTION_LINES.includes(line.template));
  const source = side ?? (directions.length === 1 ? directions[0] : undefined);
  const counts = source === undefined ? null : countsOf(source);
  return counts === null || counts.count === 0
    ? null
    : {
        text: t('record:ui.figure.sideCount', { k: counts.k, count: counts.count }),
        share: counts.k / counts.count,
      };
}

/**
 * One family's lines as they were sent, in their order. The side line opens the rule that places
 * a vote on a side: its place is counted among the lines this build has words for. A held family has
 * no lines. `dropped` counts the lines left out.
 */
export function presentFamilyLines(
  claim: FamilyClaim,
  t: RecordT,
  bind: { bodyName: string | null; testID: string },
): { props: FamilyLinesProps; dropped: number } {
  const lines: string[] = [];
  const shown: RenderedLine[] = [];
  let dropped = 0;
  let sideIndex: number | null = null;
  for (const line of claim.lines) {
    if (line.template === UNDER_REVIEW) {
      continue;
    }
    const text = presentLine(line, t);
    if (text === null) {
      dropped += 1;
      continue;
    }
    if (line.template === SIDE_LINE && sideIndex === null) {
      sideIndex = lines.length;
    }
    lines.push(text);
    shown.push(line);
  }

  let sideRule: FamilyLinesProps['sideRule'] = null;
  if (claim.sideRule !== null && sideIndex !== null) {
    const text = presentLine(claim.sideRule, t);
    if (text === null) {
      dropped += 1;
    } else {
      sideRule = { index: sideIndex, text, label: t('record:ui.sideRule.open') };
    }
  }

  return {
    props: {
      body: bind.bodyName,
      figure: figureOf(shown, t),
      lines,
      sideRule,
      testID: bind.testID,
    },
    dropped,
  };
}

/**
 * A person's own quoted words on a topic: the line as sent with the day it names, and the page the
 * words stand on. No word is added before or after the quote. Null for a held quote, and for one
 * this build has no words for, which `dropped` counts.
 */
export function presentOwnWords(
  quote: PersonQuote,
  t: RecordT,
  bind: { onOpenHistory: (() => void) | null; testID: string },
): { props: OwnWordsProps | null; dropped: number } {
  if (quote.underReview) {
    return { props: null, dropped: 0 };
  }
  const line = presentLine(quote.line, t);
  if (line === null) {
    return { props: null, dropped: 1 };
  }
  const { onOpenHistory } = bind;
  return {
    props: {
      line,
      source: { label: t('record:ui.quote.open'), url: quote.sourceUrl },
      history:
        onOpenHistory === null
          ? null
          : { label: t('record:ui.quote.history'), onPress: onOpenHistory },
      testID: bind.testID,
    },
    dropped: 0,
  };
}

/** A person's reply on a topic: whose it is, the text unchanged, and the date it was last changed. */
export function presentReplyBlock(
  reply: PersonReply,
  personName: string,
  t: RecordT,
  bind: { onEdit: (() => void) | null; testID: string },
): ReplyBlockProps {
  const { onEdit } = bind;
  return {
    label: t('record:ui.reply.label', { name: personName }),
    text: reply.text,
    updated: t('record:ui.reply.updated', { date: reply.updatedAt.slice(0, DATE_LENGTH) }),
    edit: onEdit === null ? null : { label: t('record:ui.reply.edit'), onPress: onEdit },
    testID: bind.testID,
  };
}

/**
 * The one record line under a person's row on an office page, with the page it leads to. Null
 * where the person has none, or where this build has no words for it. It reads the two counts and
 * nothing else of the person, so equal counts give equal words.
 */
export function presentRecordPointer(
  item: { recordPointer: { countedVotes: number; issuesCounted: number | null } | null },
  slug: string,
  t: RecordT,
): { text: string; href: string } | null {
  const pointer = item.recordPointer;
  if (pointer === null) {
    return null;
  }
  const text = presentLine(
    pointer.issuesCounted === null
      ? { template: 'record.office_pointer_no_issues', values: { count: pointer.countedVotes } }
      : {
          template: 'record.office_pointer',
          values: { count: pointer.countedVotes, issues: pointer.issuesCounted },
        },
    t,
  );
  return text === null ? null : { text, href: `/c/${slug}/record` };
}

/** The translate function the section's presenters read the record and funding catalogs with. */
export type RecordSectionT = TFunction<readonly ['common', 'record', 'funding']>;

const SUMMARY_LEAD = 'record.summary_lead';
const SUMMARY_TOPIC = 'record.summary_topic';
const SUMMARY_MORE = 'record.summary_more';

/** What the topic presenters are given to bind a topic's controls and links with. */
export type RecordTopicBind = {
  /** The topic's place in the section, from 0. */
  index: number;
  bodies: { names: ReadonlyMap<string, string>; several: boolean };
  onOpenHistory: (issueId: string) => void;
  /** Set for the person who owns the profile. */
  reply: { onOpen: (issueId: string) => void } | null;
  /** True while the data is stale: the controls that write take their disabled form. */
  offline: boolean;
  fundingHref: (input: { cycle: number; committees: readonly string[] }) => string;
};

/** The section and the votes page name the same bodies, independent of the selected list. */
export function recordBodyNames(
  bodies: readonly { bodyKey: string; name: string }[],
): RecordTopicBind['bodies'] {
  return {
    names: new Map(bodies.map((body) => [body.bodyKey, body.name])),
    several: bodies.length > 1,
  };
}

/** An earlier office is identified even when it is the only one with recorded votes. */
export function familyBodyName(
  claim: FamilyClaim,
  bodies: RecordTopicBind['bodies'],
): string | null {
  return bodies.several || claim.kind === 'prior_office_votes'
    ? (bodies.names.get(claim.bodyKey) ?? null)
    : null;
}

/**
 * The line that names the listed committees that gave, with the sentence that says what giving does
 * not show. The sentence is the shared renderer's; this adds where a press leads: to those rows of
 * Funding. Every other line, one that names none or
 * says what could not be read, is not drawn. A line this build has no words for is counted.
 */
export function presentTopicMoneyLine(
  topic: RecordTopic,
  personName: string,
  t: RecordSectionT,
  bind: {
    fundingHref: (input: { cycle: number; committees: readonly string[] }) => string;
    testID: string;
  },
): { props: TopicMoneyLineProps | null; dropped: number } {
  const { moneyLine } = topic;
  const rendered = moneyLine.status === 'names' ? topicLineToRendered(moneyLine, personName) : null;
  if (rendered === null) {
    return { props: null, dropped: 0 };
  }
  const line = presentLine(rendered.line, t);
  const footer = presentLine(rendered.footer, t);
  if (line === null || footer === null) {
    return { props: null, dropped: 1 };
  }
  return {
    props: {
      line,
      footer,
      href:
        moneyLine.window === null
          ? null
          : bind.fundingHref({
              cycle: moneyLine.window.toCycle,
              committees: moneyLine.committees.map((committee) => committee.key),
            }),
      testID: bind.testID,
    },
    dropped: 0,
  };
}

/**
 * One topic of a person's record: its neutral name and its parts, each as it was sent and in the
 * fixed order. Null for a topic that would be a bare heading. `dropped` counts the lines this
 * build had no words for. Nothing is counted, compared or reordered here.
 */
export function presentRecordTopic(
  topic: RecordTopic,
  personName: string,
  t: RecordSectionT,
  bind: RecordTopicBind,
): { props: RecordTopicProps; dropped: number } | null {
  const testID = `${RECORD_SECTION_TEST_IDS.topic}-${String(bind.index)}`;
  const { issueId } = topic;
  let dropped = 0;

  const families: RecordTopicProps['families'][number][] = [];
  topic.families.forEach((claim, at) => {
    const family = presentFamilyLines(claim, t, {
      bodyName: familyBodyName(claim, bind.bodies),
      testID: `${testID}-family-${String(at)}`,
    });
    dropped += family.dropped;
    // A family none of whose lines this build has words for draws nothing.
    if (family.props.lines.length > 0) {
      families.push(family.props);
    }
  });

  const larger = presentLines(topic.lines, t);
  dropped += larger.dropped;

  let ownWords: RecordTopicProps['ownWords'] = null;
  if (topic.ownWords !== null) {
    const words = presentOwnWords(topic.ownWords, t, {
      onOpenHistory: () => {
        bind.onOpenHistory(issueId);
      },
      testID: `${testID}-quote`,
    });
    dropped += words.dropped;
    ownWords = words.props;
  }

  const owner = bind.reply;
  const offlineControl = { label: t('common:states.offlineAction'), disabled: true } as const;
  let reply: RecordTopicProps['reply'] = null;
  let addReply: RecordTopicProps['addReply'] = null;
  if (topic.reply !== null) {
    reply = presentReplyBlock(topic.reply, personName, t, {
      onEdit:
        owner === null
          ? null
          : () => {
              owner.onOpen(issueId);
            },
      testID: `${testID}-reply`,
    });
    if (bind.offline && reply.edit !== null) {
      reply = { ...reply, edit: offlineControl };
    }
  } else if (owner !== null) {
    addReply = bind.offline
      ? offlineControl
      : {
          label: t('record:ui.reply.add'),
          onPress: () => {
            owner.onOpen(issueId);
          },
        };
  }

  const money = presentTopicMoneyLine(topic, personName, t, {
    fundingHref: bind.fundingHref,
    testID: `${testID}-money-line`,
  });
  dropped += money.dropped;
  const moneyLine = money.props;

  const votes =
    topic.listedCount >= 1
      ? { label: t('record:ui.topic.votes', { count: topic.listedCount }), href: topic.votesHref }
      : null;

  // What only the owner sees is no part of the record: a topic that holds nothing else is dropped.
  if (
    families.length === 0 &&
    larger.texts.length === 0 &&
    votes === null &&
    ownWords === null &&
    reply === null &&
    moneyLine === null
  ) {
    return null;
  }
  return {
    props: {
      name: topic.topicName,
      families,
      largerBills: larger.texts,
      votes,
      ownWords,
      reply,
      addReply,
      moneyLine,
      testID,
    },
    dropped,
  };
}

/**
 * A body's summary, read into the component's three places by each line's template: the lead, the
 * topic lines in the order sent, and the line that says more follow. Null where there is no lead
 * this build has words for; a line that fits no place is counted as left out.
 */
function presentSummary(
  lines: readonly RenderedLine[],
  t: RecordSectionT,
): { props: RecordSummaryProps | null; dropped: number } {
  let lead: string | null = null;
  const topics: string[] = [];
  let more: string | null = null;
  let dropped = 0;
  for (const line of lines) {
    const text = presentLine(line, t);
    if (text === null) {
      dropped += 1;
    } else if (line.template === SUMMARY_LEAD && lead === null) {
      lead = text;
    } else if (line.template === SUMMARY_TOPIC) {
      topics.push(text);
    } else if (line.template === SUMMARY_MORE && more === null) {
      more = text;
    } else {
      dropped += 1;
    }
  }
  if (lead === null) {
    return { props: null, dropped: dropped + topics.length + (more === null ? 0 : 1) };
  }
  return {
    props: { lead, topics, more, testID: RECORD_SECTION_TEST_IDS.summary },
    dropped,
  };
}

/**
 * The Record section of one person: the frame's labels, the coverage line where the record cannot
 * be shown in full, and each body and each topic in the order sent.
 * If a line has no translation in this build, the section ends with a single note.
 */
export function presentRecordSection(
  record: PersonRecord,
  personName: string,
  t: RecordSectionT,
  bind: {
    topic: Omit<RecordTopicBind, 'index' | 'bodies'>;
    ownerReply: {
      otherTopics: readonly { issueId: string; topicName: string }[];
      onSelect: (issueId: string) => void;
    } | null;
    /**
     * The topics the lens leaves, matched to `record.topics` by their issue. Left out, every topic
     * is listed. A topic keeps the place it has in the record, so its ids do not move when the lens
     * changes.
     */
    topics?: readonly RecordTopic[];
    /** The lines the section's other parts left out, for the one note at its foot. */
    alsoDropped?: number;
  },
): { props: RecordSectionProps; dropped: number } {
  let dropped = bind.alsoDropped ?? 0;

  let coverage: RecordSectionProps['coverage'] = null;
  if (
    record.coverage !== 'covered' &&
    record.coverageLine !== null &&
    !PAGE_LINES.has(record.coverageLine.template)
  ) {
    const text = presentLine(record.coverageLine, t);
    if (text === null) {
      dropped += 1;
    } else {
      const link =
        record.coverage === 'documents_only' && record.minutesUrl !== null
          ? { label: t('record:ui.coverage.minutes'), url: record.minutesUrl }
          : null;
      coverage = { text, link, testID: RECORD_SECTION_TEST_IDS.coverage };
    }
  }

  const bodyNames = recordBodyNames(record.bodies);
  const bodies = record.bodies.map((body) => {
    const lines = presentLines(
      body.lines.filter((line) => !PAGE_LINES.has(line.template)),
      t,
    );
    const summary =
      body.summary === null ? { props: null, dropped: 0 } : presentSummary(body.summary, t);
    const composition = body.composition === null ? null : presentLines(body.composition, t);
    dropped += lines.dropped + summary.dropped + (composition?.dropped ?? 0);
    return {
      id: body.bodyKey,
      name:
        body.relation === 'prior_office'
          ? t('record:ui.priorOffice', { name: body.name })
          : bodyNames.several
            ? body.name
            : null,
      lines: lines.texts,
      summary: summary.props,
      composition: composition === null ? null : composition.texts,
    };
  });

  const listed =
    bind.topics === undefined ? null : new Set(bind.topics.map((topic) => topic.issueId));
  const topics: RecordTopicProps[] = [];
  record.topics.forEach((topic, index) => {
    if (listed !== null && !listed.has(topic.issueId)) {
      return;
    }
    const presented = presentRecordTopic(topic, personName, t, {
      ...bind.topic,
      index,
      bodies: bodyNames,
    });
    if (presented !== null) {
      dropped += presented.dropped;
      topics.push(presented.props);
    }
  });

  const { ownerReply } = bind;
  return {
    props: {
      title: t('record:ui.section.title'),
      coverage,
      bodies,
      topicsNote: topics.some(({ families }) => families.some((family) => family.figure !== null))
        ? t('record:ui.section.topicsNote')
        : null,
      topics,
      note: dropped > 0 ? t('record:ui.newerLines') : null,
      ownerReply:
        ownerReply === null || ownerReply.otherTopics.length === 0
          ? null
          : {
              label: t('record:ui.reply.otherTopic'),
              options: ownerReply.otherTopics.map((other) => ({
                value: other.issueId,
                label: other.topicName,
              })),
              onSelect: ownerReply.onSelect,
            },
      partTestIDs: {
        note: RECORD_SECTION_TEST_IDS.note,
        otherTopic: RECORD_SECTION_TEST_IDS.otherTopic,
        composition: RECORD_SECTION_TEST_IDS.composition,
      },
      headingLevel: 2,
      testID: RECORD_SECTION_TEST_IDS.section,
    },
    dropped,
  };
}

/** The props of C-CommitteeList. */
export type CommitteeListProps = {
  /** The list's own label. */
  title: string;
  /** In the order sent. */
  seats: readonly {
    key: string;
    /** The seat as a sentence, as sent. */
    line: string;
    /** The committee a subcommittee belongs to, as its source writes it. */
    parent: string | null;
  }[];
  testID: string;
};

/** The props of C-ExecActionRow. */
export type ExecActionRowProps = {
  /** The act as a sentence, as sent. */
  line: string;
  /** The act's date, worded. */
  date: string;
  /** The official pages of the act, each outside the app. */
  links: readonly { id: string; label: string; url: string }[];
  testID: string;
};

/** The props of C-DocumentRow. */
export type DocumentRowProps = {
  /** The document's title as filed. */
  title: string;
  /** The document's own words, in quotation marks; null where none is sent. */
  quote: string | null;
  /** Who published it, and when. */
  meta: string;
  /** The document itself, outside the app. */
  link: { label: string; url: string } | null;
  testID: string;
};

/** The two ways the section lists its topics. */
export type RecordLensChoice = 'mine' | 'all';

/** The props of C-RecordLens. */
export type RecordLensProps = {
  /** The accessible name of the control. */
  label: string;
  value: RecordLensChoice;
  options: readonly { value: RecordLensChoice; label: string }[];
  onChange: (value: RecordLensChoice) => void;
  testID: string;
};

/** The executive block of the section: its lines, its latest acts and the way to all of them. */
export type RecordExecutiveProps = {
  title: string;
  /** One sentence per year, in the order sent. */
  summary: readonly string[];
  rows: readonly ExecActionRowProps[];
  /** The whole list; null where the block already shows every act. */
  all: { label: string; href: string; testID: string } | null;
  testID: string;
};

/** The documents block of the section. */
export type RecordDocumentsProps = {
  title: string;
  rows: readonly DocumentRowProps[];
  testID: string;
};

/** What stands under one body: its attendance per period and the committee seats. */
export type RecordBodyDepth = {
  attendance: { periods: readonly (readonly string[])[]; testID: string } | null;
  committees: CommitteeListProps | null;
};

/** The ids of the section's depth parts. A row adds its place from 0 after a hyphen. */
export const RECORD_DEPTH_PART_IDS = {
  lens: 'record.lens',
  body: 'record.body',
  executive: 'record.executive',
  executiveRow: 'record.executive-row',
  executiveAll: 'record.executive-all',
  documents: 'record.documents',
  document: 'record.document',
} as const;

/** The kind of an act's link that is the act's own document. */
const DOCUMENT_LINK = 'document';

/** Whether an address may be opened. */
function opens(url: string): boolean {
  // Never `URL`, which a phone implements only in part (L-links).
  return parseSafeUrl(url, SOURCE_URL_MAX) !== null;
}

/**
 * The control that switches the section between the viewer's issues and every topic. Null for a
 * viewer with no issues: no control is drawn then. The control hides topics and does nothing else.
 */
export function presentRecordLens(
  lens: { value: RecordLensChoice; onChange: (value: RecordLensChoice) => void; shown: boolean },
  t: RecordT,
  bind: { testID: string } = { testID: RECORD_DEPTH_PART_IDS.lens },
): RecordLensProps | null {
  if (!lens.shown) {
    return null;
  }
  return {
    label: t('record:ui.lens.label'),
    value: lens.value,
    options: [
      { value: 'mine', label: t('record:ui.lens.mine') },
      { value: 'all', label: t('record:ui.lens.all') },
    ],
    onChange: lens.onChange,
    testID: bind.testID,
  };
}

/**
 * A person's committee seats as one list: each seat's sentence as it was sent, in the order sent,
 * with the committee a subcommittee belongs to. A held seat is left out. Null where no seat has
 * words in this build; `dropped` counts the seats without. A seat's role is its sentence: nothing
 * here ranks, counts or marks one.
 */
export function presentCommitteeList(
  seats: readonly CommitteeSeatView[],
  t: RecordT,
  bind: { testID: string },
): { props: CommitteeListProps | null; dropped: number } {
  let dropped = 0;
  const shown: CommitteeListProps['seats'][number][] = [];
  seats.forEach((seat, index) => {
    if (seat.underReview || seat.line.template === UNDER_REVIEW) {
      return;
    }
    const line = presentLine(seat.line, t);
    if (line === null) {
      dropped += 1;
      return;
    }
    shown.push({
      key: `${seat.committeeKey}:${String(index)}`,
      line,
      parent: seat.parent === null ? null : seat.parent.name,
    });
  });
  return {
    props:
      shown.length === 0
        ? null
        : { title: t('record:ui.committees.title'), seats: shown, testID: bind.testID },
    dropped,
  };
}

/**
 * Attendance per period, in the order sent: each period's sentences. A period none of whose lines
 * this build has words for is left out. The figures stay inside their sentences: nothing here
 * divides, rounds or compares them.
 */
export function presentAttendance(
  periods: readonly AttendancePeriod[],
  t: RecordT,
): { periods: (readonly string[])[]; dropped: number } {
  let dropped = 0;
  const shown: (readonly string[])[] = [];
  for (const period of periods) {
    const lines = presentLines(period.lines, t);
    dropped += lines.dropped;
    if (lines.texts.length > 0) {
      shown.push(lines.texts);
    }
  }
  return { periods: shown, dropped };
}

/**
 * A person's committee seats and attendance, placed under the bodies of their record. Attendance
 * goes under the body it names. Seats go under the first current body of their scope. What fits
 * no body of the record stands after them under the name it was sent with, so nothing sent is
 * hidden. A body's parts carry its place in the section from 0.
 */
export function presentRecordService(
  service: PersonService | null,
  bodies: readonly Pick<RecordBodyView, 'bodyKey' | 'scope' | 'relation'>[],
  t: RecordT,
): {
  /** By the body's key. */
  bodies: ReadonlyMap<string, RecordBodyDepth>;
  /** What fits no body of the record. */
  rest: readonly { id: string; name: string | null; depth: RecordBodyDepth }[];
  dropped: number;
} {
  const placed = new Map<string, RecordBodyDepth>();
  const rest: { id: string; name: string | null; depth: RecordBodyDepth }[] = [];
  if (service === null) {
    return { bodies: placed, rest, dropped: 0 };
  }
  let dropped = 0;
  const idOf = (place: number, part: 'attendance' | 'committees'): string =>
    `${RECORD_DEPTH_PART_IDS.body}-${String(place)}-${part}`;

  /** The periods of one body as its part, at a place of the section; null where none has words. */
  const attendanceAt = (
    periods: readonly AttendancePeriod[],
    place: number,
  ): RecordBodyDepth['attendance'] => {
    const presented = presentAttendance(periods, t);
    dropped += presented.dropped;
    return presented.periods.length === 0
      ? null
      : { periods: presented.periods, testID: idOf(place, 'attendance') };
  };
  const seatsAt = (
    seats: readonly CommitteeSeatView[],
    place: number,
  ): CommitteeListProps | null => {
    const presented = presentCommitteeList(seats, t, { testID: idOf(place, 'committees') });
    dropped += presented.dropped;
    return presented.props;
  };

  // The body each seat stands under: the first current body of the seat's scope.
  const homeOf = (seat: CommitteeSeatView): string | null =>
    bodies.find((body) => body.relation === 'current' && body.scope === seat.scope)?.bodyKey ??
    null;

  bodies.forEach((body, place) => {
    const periods = service.attendance.filter((period) => period.bodyKey === body.bodyKey);
    const seats = service.committees.filter((seat) => homeOf(seat) === body.bodyKey);
    const depth: RecordBodyDepth = {
      attendance: periods.length === 0 ? null : attendanceAt(periods, place),
      committees: seats.length === 0 ? null : seatsAt(seats, place),
    };
    if (depth.attendance !== null || depth.committees !== null) {
      placed.set(body.bodyKey, depth);
    }
  });

  let place = bodies.length;
  const known = new Set(bodies.map((body) => body.bodyKey));
  const others: { bodyKey: string; name: string; periods: AttendancePeriod[] }[] = [];
  for (const period of service.attendance) {
    if (known.has(period.bodyKey)) {
      continue;
    }
    const group = others.find((other) => other.bodyKey === period.bodyKey);
    if (group === undefined) {
      others.push({ bodyKey: period.bodyKey, name: period.bodyName, periods: [period] });
    } else {
      group.periods.push(period);
    }
  }
  for (const other of others) {
    const attendance = attendanceAt(other.periods, place);
    if (attendance !== null) {
      rest.push({
        id: `attendance:${other.bodyKey}`,
        name: other.name,
        depth: { attendance, committees: null },
      });
      place += 1;
    }
  }
  const homeless = service.committees.filter((seat) => homeOf(seat) === null);
  if (homeless.length > 0) {
    const committees = seatsAt(homeless, place);
    if (committees !== null) {
      rest.push({ id: 'committees', name: null, depth: { attendance: null, committees } });
    }
  }
  return { bodies: placed, rest, dropped };
}

/**
 * One executive act as a row: its sentence as sent, its date, and its official pages. Null for a
 * held act, and where this build has no words for the act's line, which `dropped` counts. A
 * signature and a veto are sentences alike: no kind is marked, tinted or counted here.
 */
export function presentExecActionRow(
  row: ExecutiveActionRow,
  t: RecordT,
  bind: { testID: string },
): { props: ExecActionRowProps | null; dropped: number } {
  if (row.line.template === UNDER_REVIEW) {
    return { props: null, dropped: 0 };
  }
  const line = presentLine(row.line, t);
  if (line === null) {
    return { props: null, dropped: 1 };
  }
  return {
    props: {
      line,
      date: t('common:date', { date: row.date }),
      links: row.links.map((link, index) => ({
        id: String(index),
        label:
          link.kind === DOCUMENT_LINK
            ? t('record:ui.documents.open')
            : t('record:ui.vote.official'),
        url: link.url,
      })),
      testID: bind.testID,
    },
    dropped: 0,
  };
}

/**
 * The executive block of a person's record: the summary sentences in the order sent, the latest
 * acts, and the way to the whole list with the count the server sent, where the block does not
 * already show every act. Null where nothing of it has words in this build.
 */
export function presentExecutive(
  executive: PersonExecutive,
  t: RecordT,
): { props: RecordExecutiveProps | null; dropped: number } {
  const summary = presentLines(executive.summary, t);
  let { dropped } = summary;
  const rows: ExecActionRowProps[] = [];
  executive.latest.forEach((row, index) => {
    const presented = presentExecActionRow(row, t, {
      testID: `${RECORD_DEPTH_PART_IDS.executiveRow}-${String(index)}`,
    });
    dropped += presented.dropped;
    if (presented.props !== null) {
      rows.push(presented.props);
    }
  });
  const all =
    executive.total > executive.latest.length
      ? {
          label: t('record:ui.executive.all', { count: executive.total }),
          href: executive.href,
          testID: RECORD_DEPTH_PART_IDS.executiveAll,
        }
      : null;
  if (summary.texts.length === 0 && rows.length === 0 && all === null) {
    return { props: null, dropped };
  }
  return {
    props: {
      title: t('record:ui.executive.title'),
      summary: summary.texts,
      rows,
      all,
      testID: RECORD_DEPTH_PART_IDS.executive,
    },
    dropped,
  };
}

/**
 * One filed document as a row: its title as filed, its own words in quotation marks where it is
 * sent with them, who published it and when, and the document itself. Nothing is summarised and
 * no outcome is named. Null for a held document.
 */
export function presentDocumentRow(
  document: PersonDocument,
  t: RecordT,
  bind: { testID: string },
): DocumentRowProps | null {
  if (document.underReview) {
    return null;
  }
  const issuer = document.publisher.name;
  let meta = issuer;
  if (document.date !== null) {
    meta = t('record:ui.documents.meta', { issuer, date: document.date });
  } else if (document.year !== null) {
    meta = t('record:ui.documents.metaYear', { issuer, year: String(document.year) });
  }
  const url = [document.documentUrl, document.sourceUrl].find(opens);
  return {
    title: document.title,
    quote:
      document.quote === null ? null : t('record:ui.documents.quoted', { quote: document.quote }),
    meta,
    link: url === undefined ? null : { label: t('record:ui.documents.open'), url },
    testID: bind.testID,
  };
}

/**
 * A person's disclosures and ethics records as one list: the financial disclosures, then the
 * ethics documents, each family in the order sent. Null where there is none to draw. Nothing
 * counts, ranks or rates them.
 */
export function presentDocuments(
  documents: PersonDocuments,
  t: RecordT,
): RecordDocumentsProps | null {
  const rows = [...documents.financialDisclosures, ...documents.ethics].flatMap(
    (document, index) => {
      const row = presentDocumentRow(document, t, {
        testID: `${RECORD_DEPTH_PART_IDS.document}-${String(index)}`,
      });
      return row === null ? [] : [row];
    },
  );
  return rows.length === 0
    ? null
    : {
        title: t('record:ui.documents.title'),
        rows,
        testID: RECORD_DEPTH_PART_IDS.documents,
      };
}
