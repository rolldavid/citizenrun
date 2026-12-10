import type { ErrorCode, RecordReportReason, RecordTargetType } from '@citizenrun/shared';
import type { TFunction } from 'i18next';

import type { RecordReportSheetProps } from '@/ui/components/record-report-sheet';

import type { PresentCtx, ReportControl } from './present-funding';

/** The translate function these presenters read the catalogs with; the app's own `t` is one. */
export type ReportSheetT = TFunction<readonly ['common', 'record', 'errors']>;

/** What "Report a problem" is told about the item it stands on. */
type Target = { targetType: RecordTargetType; targetKey: string; subject: string };

/** What these presenters read of the report flow. The record feature's flow is one. */
export type ReportFlowLike = {
  /** Not null while the sheet is open. */
  target: Target | null;
  /** The reasons the open target accepts, in the order to list them. */
  reasons: readonly RecordReportReason[];
  status: 'idle' | 'sending' | 'sent' | 'error';
  errorCode: ErrorCode | null;
  result: { held: boolean; dueAt: string } | null;
  /** False for a reader with no session. */
  signedIn: boolean;
  /** The correction form. */
  supportHref: string;
  onOpen: (target: Target) => void;
};

/** What the person has entered in the sheet so far; the screen holds it and nothing stores it. */
export type ReportDraft = { reason: RecordReportReason | null; sourceUrl: string; note: string };

/** A value no catalog holds: what `t` answers for a key it does not have. */
const MISSING = '\u0000missing';

/** The length of a calendar date at the start of an instant. */
const DATE_LENGTH = 'YYYY-MM-DD'.length;

/** The label of a reason, or null when this build has no words for it. */
function reasonLabel(reason: RecordReportReason, t: ReportSheetT): string | null {
  const text: unknown = t(`record:ui.reason.${reason}`, { defaultValue: MISSING });
  return typeof text === 'string' && text !== MISSING ? text : null;
}

/**
 * The families of target, by what a report on each is checked against: money, what is said of a
 * committee, a vote with its label and its counts, and a person's own words.
 */
const MONEY_TARGETS: readonly RecordTargetType[] = [
  'money_row',
  'funding_none',
  'finance_link',
  'topic_line',
];
const COMMITTEE_TARGETS: readonly RecordTargetType[] = [
  'entity_link',
  'entity_platform',
  'entity_topic_link',
];
const VOTE_TARGETS: readonly RecordTargetType[] = ['member_vote', 'measure_label', 'claim'];
const QUOTE_TARGETS: readonly RecordTargetType[] = ['person_quote'];

/** The kind of source a report on the target is checked against: one line per family of target. */
function acceptedLine(targetType: RecordTargetType, t: ReportSheetT): string {
  if (MONEY_TARGETS.includes(targetType)) {
    return t('record:ui.report.acceptedMoney');
  }
  if (COMMITTEE_TARGETS.includes(targetType)) {
    return t('record:ui.report.acceptedCommittee');
  }
  if (VOTE_TARGETS.includes(targetType)) {
    return t('record:ui.report.acceptedVote');
  }
  if (QUOTE_TARGETS.includes(targetType)) {
    return t('record:ui.report.acceptedQuote');
  }
  // A target this build offers no report on.
  return '';
}

/**
 * The control on an item: it opens the sheet for a signed-in reader and is the correction form's
 * link for anyone else. Null when the item has no target; then no control is drawn. While
 * `offline` is true, which a host passes while its data is stale, an item with a target gets the
 * disabled form, which no press reaches.
 */
export function reportControl(
  flow: ReportFlowLike,
  target: { targetType: RecordTargetType; targetKey: string } | null,
  subject: string,
  t: ReportSheetT,
  offline = false,
): ReportControl {
  if (target === null) {
    return null;
  }
  if (offline) {
    return { label: t('common:states.offlineAction'), disabled: true };
  }
  if (!flow.signedIn) {
    return { label: t('record:ui.report.form'), href: flow.supportHref };
  }
  const { targetType, targetKey } = target;
  return {
    label: t('record:ui.report.open'),
    onPress: () => {
      flow.onOpen({ targetType, targetKey, subject });
    },
  };
}

/**
 * The report sheet's props from the flow and what the person has entered. The reasons are the
 * flow's own, in its order; with exactly one, no choice is offered and that one is the reason. A
 * refused link is said under the link field, and every other failure as the sheet's notice. A
 * report on a family's lines carries the line that says where one vote or one measure is reported.
 */
export function presentRecordReportSheet(
  flow: ReportFlowLike,
  draft: ReportDraft,
  t: ReportSheetT,
  ctx: PresentCtx,
  bind: {
    onClose: () => void;
    onReasonChange: (reason: RecordReportReason) => void;
    onSourceChange: (value: string) => void;
    onNoteChange: (value: string) => void;
    onSubmit: () => void;
    testID: string;
  },
): RecordReportSheetProps {
  const { target } = flow;
  const only = flow.reasons.length === 1 ? (flow.reasons[0] ?? null) : null;
  const reasons =
    only === null
      ? flow.reasons.flatMap((value) => {
          const label = reasonLabel(value, t);
          return label === null ? [] : [{ value, label }];
        })
      : [];

  const failed = flow.status === 'error';
  const code = failed ? flow.errorCode : null;
  let sourceError: string | null = null;
  let error: string | null = null;
  if (code === 'link_invalid' || code === 'source_not_official') {
    sourceError = t(`errors:${code}`);
  } else if (code === 'not_found') {
    error = t('record:ui.report.gone');
  } else if (code === 'handle_change_too_soon') {
    // The one code whose sentence holds a date this sheet does not have.
    error = t('errors:generic');
  } else if (code !== null) {
    error = t(`errors:${code}`);
  } else if (failed) {
    error = t('errors:generic');
  }

  const { result } = flow;
  return {
    open: target !== null,
    onClose: bind.onClose,
    title: t('record:ui.report.title'),
    subject: target === null ? '' : target.subject,
    accepted: target === null ? '' : acceptedLine(target.targetType, t),
    notAccepted: t('record:ui.report.notAccepted'),
    reasons,
    reason: only ?? draft.reason,
    onReasonChange: (value) => {
      const reason = flow.reasons.find((each) => each === value);
      if (reason !== undefined) {
        bind.onReasonChange(reason);
      }
    },
    source: {
      label: t('record:ui.report.source'),
      helper: t('record:ui.report.sourceHelper'),
      value: draft.sourceUrl,
      error: sourceError,
      onChange: bind.onSourceChange,
    },
    note: { label: t('record:ui.report.note'), value: draft.note, onChange: bind.onNoteChange },
    helper: target?.targetType === 'claim' ? t('record:ui.report.claimHelper') : null,
    submitLabel: t('record:ui.report.send'),
    onSubmit: bind.onSubmit,
    busy: flow.status === 'sending',
    error,
    sent:
      flow.status === 'sent' && result !== null
        ? {
            title: t('record:ui.report.sentTitle'),
            body: result.held ? t('record:ui.report.sentHeld') : t('record:ui.report.sentQueued'),
            due: t('record:ui.report.sentDue', { date: result.dueAt.slice(0, DATE_LENGTH) }),
            // The last button closes the sheet.
            doneLabel: t('common:done'),
          }
        : null,
    testID: bind.testID,
  };
}
