import type { FamilyClaim, PersonQuote, PersonReply, RecordVoteRow } from '@citizenrun/shared';
import type { TFunction } from 'i18next';
import type { RenderedLine } from '@citizenrun/shared/record';

import type { FamilyLinesProps } from '@/ui/components/family-lines';
import type { OwnWordsProps } from '@/ui/components/own-words';
import type { PartyTalliesProps } from '@/ui/components/party-tallies';
import type { ReplyBlockProps } from '@/ui/components/reply-block';
import type { VoteRowProps } from '@/ui/components/vote-row';
import type { VoteRowDetailProps } from '@/ui/components/vote-row-detail';

import type { PresentCtx, ReportControl } from './present-funding';
import { presentLine } from './present-line';

/** The translate function these presenters read the record catalog with; the app's own `t` is one. */
export type RecordT = TFunction<readonly ['common', 'record']>;

/** What these presenters read of a roll call. A vote row and a measure's roll call are each one. */
export type RollCallShape = Pick<
  RecordVoteRow,
  | 'plainWords'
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
 * tally line: it says "not known yet" in its place. The counts of those present and of those not
 * voting are never printed.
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
  const tally =
    roll.result === null
      ? null
      : said({
          template: 'record.tally_result',
          values: { yes: roll.tallies.yes, no: roll.tallies.no, result: roll.result },
        });
  const segments =
    roll.partyTallies === null
      ? []
      : roll.partyTallies.flatMap((entry) => {
          const text = said({
            template: 'record.party_tallies',
            values: { party: entry.party, yes: entry.yes, no: entry.no },
          });
          return text === null ? [] : [text];
        });
  const markers: string[] = [];
  if (roll.contest === 'lopsided') {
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
  bind: { onOpenReceipt: () => void; focused: boolean; testID: string },
): { props: VoteRowProps; dropped: number } {
  const roll = presentRollCall(row, t);
  let { dropped } = roll;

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

  return {
    props: {
      measure: t('record:ui.vote.measure', {
        identifier: row.measure.identifier,
        title: row.measure.title,
      }),
      meta: t('record:ui.vote.meta', { date: row.date, body: row.bodyName }),
      motion: t('record:ui.vote.motion', { motion: row.motion }),
      plainWords: roll.plainWords,
      vote: row.option === null ? null : t(`record:ui.option.${row.option}`),
      tally: roll.tally,
      resultUnknown: roll.resultUnknown,
      partyTallies: roll.partyTallies,
      markers: roll.markers,
      effect,
      counted: roll.counted,
      provisionQuote:
        row.group === 'larger' && row.label !== null
          ? t('record:ui.measure.quoted', { title: row.label.quote })
          : null,
      receipt: {
        label:
          roll.link === null
            ? t('record:ui.vote.receiptOpen')
            : t('record:ui.vote.receipt', { host: roll.link.host }),
        accessibilityLabel: t('record:ui.vote.receiptOpen'),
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
 * correction form in their place. A row with no label shows the links only.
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
    testID: string;
  },
): VoteRowDetailProps {
  const { label } = row;
  const official = row.links.find((link) => link.kind === 'roll_call');

  let reports: DetailReport[];
  if (bind.signedIn) {
    reports = [
      ...detailReport(bind.reports.vote, REPORT_VOTE_ID, t('record:ui.report.vote')),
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
        label: t('record:ui.vote.measurePage'),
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
