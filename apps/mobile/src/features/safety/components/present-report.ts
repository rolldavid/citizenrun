import { REPORT_REASONS, assertNever } from '@citizenrun/shared';
import type { ErrorCode, ReportReason, TFunction } from '@citizenrun/shared';

import { publicPageUrl } from '@/lib/navigation';
import type { ReportFlow, ReportTarget } from '@/lib/view-models/common.types';
import type { ReportSheetProps } from '@/ui/components/report-sheet';

/** What C-ReportSheet draws. The four callbacks are the overlay's, which holds what is typed. */
export type ReportSheetContent = Omit<
  ReportSheetProps,
  'onClose' | 'onReasonChange' | 'onDetailChange' | 'onSubmit'
>;

/** What is reported with the messages around it. */
const COPIES_MESSAGES: ReadonlySet<ReportTarget['type']> = new Set<ReportTarget['type']>([
  'message',
  'conversation',
  'room_message',
  'room',
]);

/** What neither a photo, a name nor a few words about oneself is reported for. */
const NOT_OF_A_PROFILE: ReadonlySet<ReportReason> = new Set<ReportReason>([
  'voting_misinfo',
  'manipulated_media',
]);

/** The reasons offered for a target, in the order the API lists them. */
function reasonsFor(type: ReportTarget['type'] | null): readonly ReportReason[] {
  return type === 'user'
    ? REPORT_REASONS.filter((reason) => !NOT_OF_A_PROFILE.has(reason))
    : REPORT_REASONS;
}

function titleOf(type: ReportTarget['type'], t: TFunction): string {
  switch (type) {
    case 'user':
      return t('safety:report.title.user');
    case 'message':
    case 'room_message':
      return t('safety:report.title.message');
    case 'conversation':
    case 'room':
      return t('safety:report.title.conversation');
    case 'person':
      return t('safety:report.title.person');
    case 'declaration':
      return t('safety:report.title.declaration');
    case 'candidacy':
      return t('safety:report.title.candidacy');
    default:
      return assertNever(type);
  }
}

// One literal call per reason, so the catalog check can read every key.
function reasonLabel(reason: ReportReason, t: TFunction): string {
  switch (reason) {
    case 'harassment':
      return t('safety:reason.harassment');
    case 'threat':
      return t('safety:reason.threat');
    case 'doxxing':
      return t('safety:reason.doxxing');
    case 'impersonation':
      return t('safety:reason.impersonation');
    case 'sexual':
      return t('safety:reason.sexual');
    case 'violence':
      return t('safety:reason.violence');
    case 'voting_misinfo':
      return t('safety:reason.votingMisinfo');
    case 'spam':
      return t('safety:reason.spam');
    case 'copyright':
      return t('safety:reason.copyright');
    case 'intimate_image':
      return t('safety:reason.intimateImage');
    case 'under_18':
      return t('safety:reason.under18');
    case 'child_safety':
      return t('safety:reason.childSafety');
    case 'manipulated_media':
      return t('safety:reason.manipulatedMedia');
    case 'other':
      return t('safety:reason.other');
    default:
      return assertNever(reason);
  }
}

/** The line under a reason that needs a word more; null for the others. */
function reasonHelper(reason: ReportReason, t: TFunction): string | null {
  switch (reason) {
    case 'voting_misinfo':
      return t('safety:reasonHelp.votingMisinfo');
    case 'intimate_image':
      return t('safety:reasonHelp.intimateImage');
    case 'child_safety':
      return t('safety:reasonHelp.childSafety');
    case 'manipulated_media':
      return t('safety:reasonHelp.manipulatedMedia');
    case 'harassment':
    case 'threat':
    case 'doxxing':
    case 'impersonation':
    case 'sexual':
    case 'violence':
    case 'spam':
    case 'copyright':
    case 'under_18':
    case 'other':
      return null;
    default:
      return assertNever(reason);
  }
}

/** The sentence of an error code; the one that needs a date the sheet does not have is the generic one. */
function errorSentence(code: ErrorCode | null, t: TFunction): string {
  return code === null || code === 'handle_change_too_soon'
    ? t('errors:generic')
    : t(`errors:${code}`);
}

/**
 * C-ReportSheet's words for a report flow: the title names what is reported, the reasons
 * are those that fit it in the order the API lists them (PC3C-08), and the one link is the content
 * policy. `input` is what the person has chosen and typed so far, held by the overlay.
 */
export function presentReportSheet(
  flow: ReportFlow,
  t: TFunction,
  input: { reason: string | null; detail: string },
): ReportSheetContent {
  return {
    open: flow.target !== null,
    title: flow.target === null ? '' : titleOf(flow.target.type, t),
    // A message is reported with the messages around it, and the sheet says so.
    note:
      flow.target !== null && COPIES_MESSAGES.has(flow.target.type)
        ? t('safety:report.messagesNote')
        : null,
    reasons: reasonsFor(flow.target?.type ?? null).map((value) => {
      const helper = reasonHelper(value, t);
      return helper === null
        ? { value, label: reasonLabel(value, t) }
        : { value, label: reasonLabel(value, t), helper };
    }),
    reason: input.reason,
    detail: input.detail,
    detailLabel: t('safety:report.detailLabel'),
    submitLabel: t('safety:report.send'),
    busy: flow.status === 'sending',
    error: flow.status === 'error' ? errorSentence(flow.errorCode, t) : null,
    sent:
      flow.status === 'sent'
        ? {
            title: t('safety:report.sentTitle'),
            body: t('safety:report.sentBody'),
            doneLabel: t('common:done'),
          }
        : null,
    links: [
      {
        label: t('safety:report.policyLink'),
        href: publicPageUrl('/content-policy'),
        external: true,
        testID: 'safety.report-policy',
      },
    ],
    testID: 'safety.report-sheet',
  };
}
