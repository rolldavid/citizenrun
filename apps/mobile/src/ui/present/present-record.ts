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
  ReportTarget,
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

import type { PresentCtx, ReportControl } from './present-funding';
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
  tally: string | null;
  resultUnknown: string | null;
  partyTallies: PartyTalliesProps | null;
  markers: string[];
  counted: string | null;
  /** The official page of the roll call; null where none is sent. */
  link: { host: string; url: string } | null;
  /** The lines this build had no words for. */
  dropped: number;
};

const UNDER_REVIEW: RenderedLine = { template: 'record.under_review', values: {} };
const TAGGED_BY_MODEL: RenderedLine = { template: 'record.tagged_by_model', values: {} };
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

/** The ids of the detail's links and report controls. */
const SOURCE_ID = 'source';
const MEASURE_ID = 'measure';
const REPORT_VOTE_ID = 'report-vote';
const REPORT_LABEL_ID = 'report-label';

/** The length of a calendar date at the start of an instant. */
const DATE_LENGTH = 'YYYY-MM-DD'.length;

/**
 * The parts of a row that describe the roll call itself. The only lines filled here are those
 * tied one to one to a field: the tally and result, one segment per party in the order sent, the
 * lopsided marker and the changed-text marker, in that order. A roll call with no result has no
 * tally line: it says "not known yet" in its place. A roll call worked out from its result gives the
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
  let counted: string | null = null;
  if (roll.counted === true) {
    counted = t('record:ui.counted.yes');
  } else if (roll.counted === false && roll.notCountedReason !== null) {
    counted = t(`record:ui.notCounted.${roll.notCountedReason}`);
  }
  const official = roll.links.find((link) => link.kind === 'roll_call');

  return {
    plainWords,
    tally,
    resultUnknown: roll.result === null ? t('common:notKnownYet') : null,
    partyTallies: segments.length === 0 ? null : { text: segments.join('; ') },
    markers,
    counted,
    link: official === undefined ? null : { host: official.host, url: official.url },
    dropped,
  };
}

/**
 * A vote row's props. Every option has its words, so not voting is shown as recorded. Where the
 * server sends no effect and no counted flag, none is drawn: the stage of a body is never tested
 * here. `dropped` counts the lines this build had no words for.
 */
export function presentVoteRow(
  row: RecordVoteRow,
  t: RecordT,
  ctx: PresentCtx,
  bind: {
    onOpenReceipt: () => void;
    focused: boolean;
    testID: string;
    /** The id of the marker that says where the vote was read; the row's own id with `-source` when left out. */
    sourceTestID?: string;
  },
): { props: VoteRowProps; dropped: number } {
  const roll = presentRollCall(row, t);
  let { dropped } = roll;

  // Where the vote was read, as sent: the last marker before the local line.
  let sourceMarker: NonNullable<VoteRowProps['sourceMarker']> | null = null;
  if (row.sourceLine !== null) {
    const marker = presentLine(row.sourceLine, t);
    if (marker === null) {
      dropped += 1;
    } else {
      sourceMarker = {
        index: roll.markers.length,
        testID: bind.sourceTestID ?? `${bind.testID}-source`,
      };
      roll.markers.push(marker);
    }
  }

  if (row.localLine !== null) {
    const marker = presentLine(row.localLine, t);
    if (marker === null) {
      dropped += 1;
    } else {
      roll.markers.push(marker);
    }
  }

  let effect: string | null = null;
  if (row.label !== null && row.label.effect !== null) {
    effect = presentLine(row.label.effect, t);
    if (effect === null) {
      dropped += 1;
    }
  }
  let underReview: string | null = null;
  if (row.underReview) {
    underReview = presentLine(UNDER_REVIEW, t);
    if (underReview === null) {
      dropped += 1;
    }
  }

  // The receipt row is named by the words it shows, so its spoken name holds its visible label.
  const receiptLabel =
    roll.link === null
      ? t('record:ui.vote.receiptOpen')
      : t('record:ui.vote.receipt', { host: roll.link.host });

  return {
    props: {
      measure: t('record:ui.vote.measure', {
        identifier: row.measure.identifier,
        title: row.measure.title,
      }),
      meta: t('record:ui.vote.meta', { date: row.date, body: row.bodyName }),
      motion: t('record:ui.vote.motion', { motion: row.motion }),
      plainWords: roll.plainWords,
      vote:
        row.option === null
          ? null
          : row.voteBasis === 'tally_derived'
            ? t(`record:ui.optionWorkedOut.${row.option}`)
            : t(`record:ui.option.${row.option}`),
      // A vote the record does not name never reads as one it names (D-1138).
      ...(row.option !== null && row.voteBasis === 'tally_derived'
        ? { workedOut: t('record:ui.vote.workedOut') }
        : {}),
      tally: roll.tally,
      resultUnknown: roll.resultUnknown,
      partyTallies: roll.partyTallies,
      markers: roll.markers,
      ...(sourceMarker === null ? {} : { sourceMarker }),
      effect,
      counted: roll.counted,
      provisionQuote:
        row.group === 'larger' && row.label !== null
          ? t('record:ui.measure.quoted', { title: row.label.quote })
          : null,
      receipt: {
        label: receiptLabel,
        accessibilityLabel: receiptLabel,
        onPress: bind.onOpenReceipt,
      },
      underReview,
      focused: bind.focused,
      testID: bind.testID,
    },
    dropped,
  };
}

type DetailReport = VoteRowDetailProps['reports'][number];

/** One report control of the detail under its own words; the offline form keeps its own label. */
function detailReport(control: ReportControl, id: string, label: string): DetailReport[] {
  if (control === null) {
    return [];
  }
  if ('disabled' in control) {
    return [{ id, label: control.label, disabled: true }];
  }
  if ('href' in control) {
    return [{ id, label: control.label, href: control.href }];
  }
  return [{ id, label, onPress: control.onPress }];
}

/**
 * The detail behind a vote row: the quote that put the measure under the topic, the line that
 * says a model made the label, whether a person has checked it, the official page and the
 * measure's page, and the report controls. A reader with no session gets one link to the
 * correction form in their place. A row with no label shows the links only. A vote read from the
 * minutes shows the minutes' own sentence above the links, whose first is the minutes themselves.
 */
export function presentVoteRowDetail(
  row: RecordVoteRow,
  t: RecordT,
  ctx: PresentCtx,
  bind: {
    open: boolean;
    onClose: () => void;
    onOpenLink: (url: string) => void;
    measureHref: string;
    reports: { vote: ReportControl; label: ReportControl };
    signedIn: boolean;
    supportHref: string;
    share: { label: string; onPress: () => void } | null;
    /** False for a vote with no topic: the measure's link then promises no labels. Default true. */
    labelled?: boolean;
    testID: string;
  },
): VoteRowDetailProps {
  const { label } = row;
  const official = row.links.find((link) => link.kind === 'roll_call');
  const workedOut = row.option !== null && row.voteBasis === 'tally_derived';

  let reports: DetailReport[];
  if (bind.signedIn) {
    reports = [
      ...detailReport(
        bind.reports.vote,
        REPORT_VOTE_ID,
        workedOut ? t('record:ui.report.voteWorkedOut') : t('record:ui.report.vote'),
      ),
      ...detailReport(bind.reports.label, REPORT_LABEL_ID, t('record:ui.report.label')),
    ];
  } else if (bind.reports.vote !== null && 'disabled' in bind.reports.vote) {
    reports = detailReport(bind.reports.vote, REPORT_VOTE_ID, t('record:ui.report.form'));
  } else {
    reports = [{ id: REPORT_VOTE_ID, label: t('record:ui.report.form'), href: bind.supportHref }];
  }

  return {
    open: bind.open,
    onClose: bind.onClose,
    title: row.measure.identifier,
    quote:
      label === null
        ? null
        : {
            text: t('record:ui.measure.quoted', { title: label.quote }),
            source: label.quoteSource,
          },
    // Every label on a person's row is model-made.
    confidenceLine: label === null ? null : presentLine(TAGGED_BY_MODEL, t),
    labelStatus: label === null ? null : t(`record:ui.label.${label.status}`),
    ...(workedOut
      ? {
          workedOut:
            row.option === 'absent' || row.option === 'excused'
              ? t('record:ui.vote.workedOutAttendance')
              : t('record:ui.vote.workedOutHow'),
        }
      : {}),
    // The minutes' vote sentence as printed; a structured row and a held one send none.
    ...(row.sourceQuote === null
      ? {}
      : {
          minutes: {
            label: t('record:ui.vote.minutesQuote'),
            quote: t('record:ui.measure.quoted', { title: row.sourceQuote }),
          },
        }),
    links: [
      ...(official === undefined
        ? []
        : [
            {
              id: SOURCE_ID,
              label: t('record:ui.vote.receipt', { host: official.host }),
              host: official.host,
              url: official.url,
              href: null,
            },
          ]),
      {
        id: MEASURE_ID,
        label:
          bind.labelled === false
            ? t('record:ui.vote.measureOnly')
            : t('record:ui.vote.measurePage'),
        host: null,
        url: null,
        href: bind.measureHref,
      },
    ],
    onOpen: bind.onOpenLink,
    reports,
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
 * a vote on a side: its place is counted among the lines this build has words for. A held family
 * is the one line that says so. `dropped` counts the lines left out.
 */
export function presentFamilyLines(
  claim: FamilyClaim,
  t: RecordT,
  ctx: PresentCtx,
  bind: { bodyName: string | null; report: ReportControl; testID: string },
): { props: FamilyLinesProps; dropped: number } {
  const lines: string[] = [];
  const shown: RenderedLine[] = [];
  let dropped = 0;
  let sideIndex: number | null = null;
  for (const line of claim.lines) {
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

  const [only] = claim.lines;
  return {
    props: {
      body: bind.bodyName,
      figure: figureOf(shown, t),
      lines,
      sideRule,
      underReview:
        claim.lines.length === 1 && only !== undefined && only.template === UNDER_REVIEW.template,
      report: bind.report,
      testID: bind.testID,
    },
    dropped,
  };
}

/**
 * A person's own quoted words on a topic: the line as sent, the page it is from and the date the
 * page was checked. No word is added before or after the quote. A held quote shows neither its
 * words nor its source. `dropped` counts the lines this build had no words for.
 */
export function presentOwnWords(
  quote: PersonQuote,
  t: RecordT,
  ctx: PresentCtx,
  bind: {
    onOpenHistory: (() => void) | null;
    report: ReportControl;
    onOpen: (url: string) => void;
    testID: string;
  },
): { props: OwnWordsProps; dropped: number } {
  let dropped = 0;
  let line: string | null = null;
  let underReview: string | null = null;
  if (quote.underReview) {
    underReview = presentLine(UNDER_REVIEW, t);
    if (underReview === null) {
      dropped += 1;
    }
  } else {
    line = presentLine(quote.line, t);
    if (line === null) {
      dropped += 1;
    }
  }
  const { onOpenHistory } = bind;
  return {
    props: {
      line,
      source: quote.underReview ? null : { label: quote.sourceDomain, url: quote.sourceUrl },
      checked: t('record:ui.quote.checked', { date: quote.checkedOn }),
      history:
        onOpenHistory === null
          ? null
          : { label: t('record:ui.quote.history'), onPress: onOpenHistory },
      report: bind.report,
      underReview,
      onOpen: bind.onOpen,
      testID: bind.testID,
    },
    dropped,
  };
}

/** A person's reply on a topic: whose it is, the text unchanged, and the date it was last changed. */
export function presentReplyBlock(
  reply: PersonReply,
  personName: string,
  t: RecordT,
  ctx: PresentCtx,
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
  report: (target: ReportTarget | null, subject: string) => ReportControl;
  onOpenHistory: (issueId: string) => void;
  onOpenLink: (url: string) => void;
  /** Set for the person who owns the profile. */
  reply: { onOpen: (issueId: string) => void } | null;
  /** True while the data is stale: the controls that write take their disabled form. */
  offline: boolean;
  fundingHref: (input: { cycle: number; committees: readonly string[] }) => string;
  topicListHref: (issueId: string) => string;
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
 * The line that names listed committees under a topic, with its footer. Null where topic lines are
 * not live: nothing is drawn then, not even a gap. A line is never drawn without its footer, so
 * where this build has no words for either, the line is left out and counted. The sentence is the
 * shared renderer's; this adds where a press leads. A line that names committees leads to those
 * rows of Funding, and the topic's list is a control of its own. A "none" line leads to the list,
 * unless some committees could not be checked: then its press names them. A held line and the
 * coverage lines lead nowhere.
 */
export function presentTopicMoneyLine(
  topic: RecordTopic,
  personName: string,
  t: RecordSectionT,
  bind: {
    fundingHref: (input: { cycle: number; committees: readonly string[] }) => string;
    topicListHref: (issueId: string) => string;
    report: ReportControl;
    testID: string;
  },
): { props: TopicMoneyLineProps; dropped: number } | null {
  const { moneyLine } = topic;
  const rendered = topicLineToRendered(moneyLine, personName);
  if (rendered === null) {
    return null;
  }
  const line = presentLine(rendered.line, t);
  const footer = presentLine(rendered.footer, t);
  if (line === null || footer === null) {
    return { props: emptyMoneyLine(bind.testID), dropped: 1 };
  }

  const list = { label: t('record:ui.topicLine.list'), href: bind.topicListHref(topic.issueId) };
  const props: TopicMoneyLineProps = {
    ...emptyMoneyLine(bind.testID),
    line,
    footer,
  };
  // The coverage lines (no link, a gap in the window, a race not matched yet) lead nowhere.
  const { status } = moneyLine;
  if (status === 'names') {
    if (moneyLine.window !== null) {
      props.href = bind.fundingHref({
        cycle: moneyLine.window.toCycle,
        committees: moneyLine.committees.map((committee) => committee.key),
      });
    }
    props.list = list;
    props.report = bind.report;
  } else if (status === 'none') {
    if (moneyLine.uncheckedCommittees.length === 0) {
      props.href = list.href;
    } else {
      props.unchecked = {
        title: t('funding:ui.topicLine.unchecked'),
        names: moneyLine.uncheckedCommittees.map((committee) => committee.name),
        list,
      };
    }
    props.report = bind.report;
  } else if (status === 'under_review') {
    props.underReview = true;
  }
  return { props, dropped: 0 };
}

/** A topic line with nothing in it: the form the presenter fills, and what a dropped line returns. */
function emptyMoneyLine(testID: string): TopicMoneyLineProps {
  return {
    line: '',
    footer: '',
    onPress: null,
    href: null,
    list: null,
    unchecked: null,
    report: null,
    underReview: false,
    testID,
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
  ctx: PresentCtx,
  bind: RecordTopicBind,
): { props: RecordTopicProps; dropped: number } | null {
  const testID = `${RECORD_SECTION_TEST_IDS.topic}-${String(bind.index)}`;
  const { issueId } = topic;
  let dropped = 0;

  const families: RecordTopicProps['families'][number][] = [];
  topic.families.forEach((claim, at) => {
    const family = presentFamilyLines(claim, t, ctx, {
      bodyName: familyBodyName(claim, bind.bodies),
      report: bind.report(claim.reportTarget, topic.topicName),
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
    const quote = topic.ownWords;
    const words = presentOwnWords(quote, t, ctx, {
      onOpenHistory: () => {
        bind.onOpenHistory(issueId);
      },
      report: bind.report(quote.reportTarget, topic.topicName),
      onOpen: bind.onOpenLink,
      testID: `${testID}-quote`,
    });
    dropped += words.dropped;
    if (words.props.line !== null || words.props.underReview !== null) {
      ownWords = words.props;
    }
  }

  const owner = bind.reply;
  const offlineControl = { label: t('common:states.offlineAction'), disabled: true } as const;
  let reply: RecordTopicProps['reply'] = null;
  let addReply: RecordTopicProps['addReply'] = null;
  if (topic.reply !== null) {
    reply = presentReplyBlock(topic.reply, personName, t, ctx, {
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
    topicListHref: bind.topicListHref,
    report: bind.report(topic.reportTarget, topic.topicName),
    testID: `${testID}-money-line`,
  });
  dropped += money?.dropped ?? 0;
  const moneyLine = money === null || money.dropped > 0 ? null : money.props;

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
 * be shown in full, each body and each topic in the order sent, and the fixed footers.
 * If a line has no translation in this build, the section ends with a single note.
 */
export function presentRecordSection(
  record: PersonRecord,
  personName: string,
  t: RecordSectionT,
  ctx: PresentCtx,
  bind: {
    methodHref: string;
    coverageHref: string;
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
  if (record.coverage !== 'covered' && record.coverageLine !== null) {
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
    const lines = presentLines(body.lines, t);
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
    const presented = presentRecordTopic(topic, personName, t, ctx, {
      ...bind.topic,
      index,
      bodies: bodyNames,
    });
    if (presented !== null) {
      dropped += presented.dropped;
      topics.push(presented.props);
    }
  });

  const footers = presentLines(record.footers, t);
  dropped += footers.dropped;

  const { ownerReply } = bind;
  return {
    props: {
      title: t('record:ui.section.title'),
      method: { label: t('record:ui.section.method'), href: bind.methodHref },
      coverage,
      bodies,
      topicsNote: topics.some(({ families }) => families.some((family) => family.figure !== null))
        ? t('record:ui.section.topicsNote')
        : null,
      topics,
      footers: {
        lines: footers.texts,
        links: [
          { label: t('record:ui.footer.method'), href: bind.methodHref },
          { label: t('record:ui.footer.coverage'), href: bind.coverageHref },
        ],
        note: dropped > 0 ? t('record:ui.newerLines') : null,
        testID: RECORD_SECTION_TEST_IDS.footers,
      },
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
        method: RECORD_SECTION_TEST_IDS.method,
        asOf: RECORD_SECTION_TEST_IDS.asOf,
        footers: RECORD_SECTION_TEST_IDS.footers,
        otherTopic: RECORD_SECTION_TEST_IDS.otherTopic,
        composition: RECORD_SECTION_TEST_IDS.composition,
      },
      headingLevel: 2,
      testID: RECORD_SECTION_TEST_IDS.section,
    },
    dropped,
  };
}

/** A source of a line: its host, which is the link's words, and its address. */
export type RecordSourceLink = { host: string; url: string };

/** One period's attendance sentences, as sent, with the page they are counted from. */
export type AttendanceProps = { lines: readonly string[]; source: RecordSourceLink | null };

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
    /** Every source that lists the seat: both, where two disagree. */
    sources: readonly RecordSourceLink[];
    report: ReportControl;
    /** The line of a held seat, drawn alone in place of the seat; null otherwise. */
    underReview: string | null;
  }[];
  testID: string;
};

/** The props of C-ExecActionRow. */
export type ExecActionRowProps = {
  /** The act as a sentence, as sent; null for a held act. */
  line: string | null;
  /** The act's date, worded; null for a held act. */
  date: string | null;
  /** The official pages of the act, each outside the app; `host` where the label does not name it. */
  links: readonly { id: string; label: string; host: string | null; url: string }[];
  report: ReportControl;
  /** The line of a held act; null otherwise. */
  underReview: string | null;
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
  link: { label: string; host: string; url: string } | null;
  report: ReportControl;
  /** The line of a held document; null otherwise. */
  underReview: string | null;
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
  attendance: { periods: readonly AttendanceProps[]; testID: string } | null;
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

/** A source's address under its host, or null for an address that is not acceptable. */
function sourceLink(url: string): RecordSourceLink | null {
  // Never `URL`, which a phone implements only in part (L-links).
  const safe = parseSafeUrl(url, SOURCE_URL_MAX);
  return safe === null ? null : { host: safe.domain, url };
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
 * with the committee a subcommittee belongs to and every source that lists the seat. Null where no
 * seat has words in this build. `dropped` counts the seats left out. A seat's role is its sentence:
 * nothing here ranks, counts or marks one.
 */
export function presentCommitteeList(
  seats: readonly CommitteeSeatView[],
  t: RecordT,
  ctx: PresentCtx,
  bind: { report: (seat: CommitteeSeatView) => ReportControl; testID: string },
): { props: CommitteeListProps | null; dropped: number } {
  let dropped = 0;
  const shown: CommitteeListProps['seats'][number][] = [];
  seats.forEach((seat, index) => {
    const line = presentLine(seat.line, t);
    if (line === null) {
      dropped += 1;
      return;
    }
    const key = `${seat.committeeKey}:${String(index)}`;
    if (seat.underReview || seat.line.template === UNDER_REVIEW.template) {
      // A held seat is the notice and nothing of the seat.
      shown.push({ key, line, parent: null, sources: [], report: null, underReview: line });
      return;
    }
    const sources: RecordSourceLink[] = [];
    for (const source of seat.sources) {
      const link = sourceLink(source.url);
      if (link !== null && !sources.some((other) => other.url === link.url)) {
        sources.push(link);
      }
    }
    shown.push({
      key,
      line,
      parent: seat.parent === null ? null : seat.parent.name,
      sources,
      report: bind.report(seat),
      underReview: null,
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
 * Attendance per period, in the order sent: each period's sentences and the page they are counted
 * from. A period none of whose lines this build has words for is left out. The figures stay inside
 * their sentences: nothing here divides, rounds or compares them.
 */
export function presentAttendance(
  periods: readonly AttendancePeriod[],
  t: RecordT,
): { periods: AttendanceProps[]; dropped: number } {
  let dropped = 0;
  const shown: AttendanceProps[] = [];
  for (const period of periods) {
    const lines = presentLines(period.lines, t);
    dropped += lines.dropped;
    if (lines.texts.length > 0) {
      shown.push({ lines: lines.texts, source: sourceLink(period.sourceUrl) });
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
  ctx: PresentCtx,
  bind: { seatReport: (seat: CommitteeSeatView) => ReportControl },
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
    const presented = presentCommitteeList(seats, t, ctx, {
      report: bind.seatReport,
      testID: idOf(place, 'committees'),
    });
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
 * One executive act as a row: its sentence as sent, its date, and its official pages. An act sent
 * as the under-review line is that notice and nothing of the act. Null where this build has no
 * words for the act's line; `dropped` counts it. A signature and a veto are sentences alike: no
 * kind is marked, tinted or counted here.
 */
export function presentExecActionRow(
  row: ExecutiveActionRow,
  t: RecordT,
  ctx: PresentCtx,
  bind: { report: ReportControl; testID: string },
): { props: ExecActionRowProps | null; dropped: number } {
  const line = presentLine(row.line, t);
  if (line === null) {
    return { props: null, dropped: 1 };
  }
  if (row.line.template === UNDER_REVIEW.template) {
    return {
      props: {
        line: null,
        date: null,
        links: [],
        report: null,
        underReview: line,
        testID: bind.testID,
      },
      dropped: 0,
    };
  }
  return {
    props: {
      line,
      date: t('common:date', { date: row.date }),
      links: row.links.map((link, index) =>
        link.kind === DOCUMENT_LINK
          ? {
              id: String(index),
              label: t('record:ui.documents.open'),
              host: link.host,
              url: link.url,
            }
          : {
              id: String(index),
              label: t('record:ui.vote.receipt', { host: link.host }),
              host: null,
              url: link.url,
            },
      ),
      report: bind.report,
      underReview: null,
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
  ctx: PresentCtx,
  bind: { report: (row: ExecutiveActionRow) => ReportControl },
): { props: RecordExecutiveProps | null; dropped: number } {
  const summary = presentLines(executive.summary, t);
  let { dropped } = summary;
  const rows: ExecActionRowProps[] = [];
  executive.latest.forEach((row, index) => {
    const presented = presentExecActionRow(row, t, ctx, {
      report: bind.report(row),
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
 * no outcome is named. A held document keeps its title and shows the notice in place of the rest.
 * Null where a held document's notice has no words in this build; `dropped` counts it.
 */
export function presentDocumentRow(
  document: PersonDocument,
  t: RecordT,
  ctx: PresentCtx,
  bind: { report: ReportControl; testID: string },
): { props: DocumentRowProps | null; dropped: number } {
  const issuer = document.publisher.name;
  let meta = issuer;
  if (document.date !== null) {
    meta = t('record:ui.documents.meta', { issuer, date: document.date });
  } else if (document.year !== null) {
    meta = t('record:ui.documents.metaYear', { issuer, year: String(document.year) });
  }
  if (document.underReview) {
    const underReview = presentLine(UNDER_REVIEW, t);
    return underReview === null
      ? { props: null, dropped: 1 }
      : {
          props: {
            title: document.title,
            quote: null,
            meta,
            link: null,
            report: null,
            underReview,
            testID: bind.testID,
          },
          dropped: 0,
        };
  }
  const link = sourceLink(document.documentUrl) ?? sourceLink(document.sourceUrl);
  return {
    props: {
      title: document.title,
      quote:
        document.quote === null ? null : t('record:ui.documents.quoted', { quote: document.quote }),
      meta,
      link: link === null ? null : { label: t('record:ui.documents.open'), ...link },
      report: bind.report,
      underReview: null,
      testID: bind.testID,
    },
    dropped: 0,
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
  ctx: PresentCtx,
  bind: { report: (document: PersonDocument) => ReportControl },
): { props: RecordDocumentsProps | null; dropped: number } {
  let dropped = 0;
  const rows: DocumentRowProps[] = [];
  [...documents.financialDisclosures, ...documents.ethics].forEach((document, index) => {
    const presented = presentDocumentRow(document, t, ctx, {
      report: bind.report(document),
      testID: `${RECORD_DEPTH_PART_IDS.document}-${String(index)}`,
    });
    dropped += presented.dropped;
    if (presented.props !== null) {
      rows.push(presented.props);
    }
  });
  return {
    props:
      rows.length === 0
        ? null
        : {
            title: t('record:ui.documents.title'),
            rows,
            testID: RECORD_DEPTH_PART_IDS.documents,
          },
    dropped,
  };
}
