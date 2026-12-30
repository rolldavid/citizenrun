// When reports hide a post, a comment or a message of a room, and how soon admins hear of it (L-auto-hide, D-352, D-484).
import type { ReportReason } from '../schemas/safety.ts';
import { NEW_ACCOUNT_DAYS, isNewAccount } from './account-age.ts';

export const AUTO_HIDE_DISTINCT_ADDRESSES = 3; // L-auto-hide
export const REPORTER_MIN_AGE_DAYS = NEW_ACCOUNT_DAYS; // L-auto-hide: a reporter counts from 7 days
export const REPORTER_DISMISSED_LIMIT = 3; // L-auto-hide

export type OpenReport = {
  reason: ReportReason;
  countsTowardHide: boolean;
  reporterAddrHash: string | null;
};
export type AutoHideTarget = {
  type:
    | 'post'
    | 'comment'
    | 'user'
    | 'message'
    | 'person'
    | 'conversation'
    | 'declaration'
    | 'candidacy'
    | 'room_message'
    | 'room';
  hasMedia: boolean;
};
export type AutoHideResult = {
  hide: boolean;
  trigger: 'three_reports' | 'child_safety' | 'intimate_image' | null;
  alert: 'now' | 'digest';
};

/** The reasons that alert admins at once, whether or not the report counts (L-auto-hide). */
const ALERT_NOW_REASONS: ReadonlySet<ReportReason> = new Set<ReportReason>([
  'child_safety',
  'intimate_image',
  'threat',
]);

/** Decided once, when the report is inserted (reports.counts_toward_hide). */
export function countsTowardHide(
  reporterCreatedAt: Date,
  dismissedReportsLast30Days: number,
  now: Date,
): boolean {
  if (!Number.isInteger(dismissedReportsLast30Days) || dismissedReportsLast30Days < 0) {
    throw new RangeError('The dismissed report count must be a whole number of zero or more.');
  }
  return (
    !isNewAccount(reporterCreatedAt, now) && dismissedReportsLast30Days < REPORTER_DISMISSED_LIMIT
  );
}

/** Whether the target is hidden now, why, and whether admins are alerted at once or in the daily digest. */
export function autoHide(
  target: AutoHideTarget,
  openReports: readonly OpenReport[],
): AutoHideResult {
  const counting = openReports.filter((report) => report.countsTowardHide);
  let trigger: AutoHideResult['trigger'] = null;
  if (target.type === 'post' || target.type === 'comment' || target.type === 'room_message') {
    const urgentPossible = target.type !== 'comment' && target.hasMedia;
    const hasCounting = (reason: ReportReason): boolean =>
      counting.some((report) => report.reason === reason);
    const addresses = new Set<string>();
    for (const report of counting) {
      if (report.reporterAddrHash !== null) {
        addresses.add(report.reporterAddrHash);
      }
    }
    if (urgentPossible && hasCounting('child_safety')) {
      trigger = 'child_safety';
    } else if (urgentPossible && hasCounting('intimate_image')) {
      trigger = 'intimate_image';
    } else if (addresses.size >= AUTO_HIDE_DISTINCT_ADDRESSES) {
      trigger = 'three_reports';
    }
  }
  const hide = trigger !== null;
  const alertNow = hide || openReports.some((report) => ALERT_NOW_REASONS.has(report.reason));
  return { hide, trigger, alert: alertNow ? 'now' : 'digest' };
}
