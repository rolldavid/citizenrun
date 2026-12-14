// The view-model pieces the Funding section, the committee page, the method pages and the report
// flow share.
import type { ErrorCode } from '@citizenrun/shared';
import type { RecordReportReason, RecordTargetType } from '@citizenrun/shared/api';

/** A section drawn inside another screen. null in place of this type means the section is switched off. */
export type SectionState<T> =
  | { status: 'loading' }
  | { status: 'error'; code: ErrorCode; onRetry: () => void }
  | { status: 'ready'; data: T; refreshing: boolean; stale: boolean };

/** What "Report a problem" needs to know about the item it sits on: the item's ReportTarget as sent, plus the subject. */
export type ReportSheetTarget = {
  targetType: RecordTargetType; // the item's reportTarget, as sent
  targetKey: string; // as sent; never derived on the client
  subject: string; // data for the sheet's title: a committee's name, a measure's identifier, a topic's name
};

export type RecordReportFlow = {
  target: ReportSheetTarget | null; // not null: the sheet is open
  reasons: readonly RecordReportReason[]; // reasonsFor(target.targetType) of L-record-hold, in its order; the client holds no copy
  status: 'idle' | 'sending' | 'sent' | 'error';
  errorCode: ErrorCode | null; // source_not_official, link_invalid, measure_recently_reviewed, account_too_new,
  // daily_limit_reached, rate_limited, not_found, onboarding_incomplete
  result: { held: boolean; dueAt: string } | null; // RecordReportCreated, after 'sent'
  signedIn: boolean; // false: the control is a link to the correction form
  supportHref: string; // PUBLIC_URL + '/support'
  onOpen: (target: ReportSheetTarget) => void;
  onSubmit: (input: { reason: RecordReportReason; sourceUrl: string; note: string | null }) => void; // E-REC-05
  onClose: () => void;
};

/** Sharing one receipt: its stable link, never an image. */
export type ReceiptShare = { onShare: (itemUrl: string) => void } | null;

/** Where a deep link asks the screen to land (L-record-item-url's query parameters). */
export type ItemFocus = {
  param:
    | 'row'
    | 'link'
    | 'none'
    | 'committees'
    | 'vote'
    | 'family'
    | 'quote'
    | 'topicLine'
    | 'label'
    | 'topic'
    | 'fact'
    | 'platform';
  value: string;
} | null;
