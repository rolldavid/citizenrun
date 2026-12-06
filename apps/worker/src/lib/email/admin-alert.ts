import { assertNever } from '@citizenrun/shared';
import type { AdminAlertKind } from '@citizenrun/shared';
import type { EmailParts, EmailTemplateData, NotificationsT } from './render.ts';

// i18next escapes nothing: the text body is plain text and the layout escapes the HTML once. Spread
// into each call's options, so the catalog check reads only the interpolated values.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

/** The subject types an admin alert names; a record report has its own admin page. */
export type AdminAlertSubject =
  'report' | 'removal_request' | 'post' | 'comment' | 'legal_hold' | 'record_report';

/**
 * The admin path an alert's one link opens, after `ADMIN_URL`: the record report's own page for a
 * `record_report` subject, the moderation queue for every other (D-801).
 */
export function adminAlertPath(subjectType: AdminAlertSubject, subjectId: string): string {
  return subjectType === 'record_report'
    ? `/admin/records/reports/${encodeURIComponent(subjectId)}`
    : '/admin/queue';
}

// One explicit key per kind, so the catalog check sees every key read.
function sentence(kind: AdminAlertKind, t: NotificationsT): string {
  switch (kind) {
    case 'child_safety_report':
      return t('notifications:adminAlert.childSafetyReport', PLAIN_TEXT);
    case 'intimate_image_report':
      return t('notifications:adminAlert.intimateImageReport', PLAIN_TEXT);
    case 'intimate_image_request':
      return t('notifications:adminAlert.intimateImageRequest', PLAIN_TEXT);
    case 'threat_report':
      return t('notifications:adminAlert.threatReport', PLAIN_TEXT);
    case 'auto_hidden':
      return t('notifications:adminAlert.autoHidden', PLAIN_TEXT);
    case 'report_sla':
      return t('notifications:adminAlert.reportSla', PLAIN_TEXT);
    case 'removal_due':
      return t('notifications:adminAlert.removalDue', PLAIN_TEXT);
    case 'removal_overdue':
      return t('notifications:adminAlert.removalOverdue', PLAIN_TEXT);
    case 'cybertip_task':
      return t('notifications:adminAlert.cybertipTask', PLAIN_TEXT);
    case 'record_report_due':
      return t('notifications:adminAlert.recordReportDue', PLAIN_TEXT);
    case 'record_report_overdue':
      return t('notifications:adminAlert.recordReportOverdue', PLAIN_TEXT);
    default:
      return assertNever(kind);
  }
}

/**
 * The email every admin gets for one alert (D-801): the kind's sentence as the subject and the
 * body, one button to the item's admin page, and the address line while the postal address is
 * known. No unsubscribe: an admin alert cannot be turned off.
 */
export function adminAlertParts(
  data: EmailTemplateData['admin_alert'],
  t: NotificationsT,
): EmailParts {
  const { postalAddress } = data.contacts;
  const text = sentence(data.kind, t);
  return {
    subject: text,
    paragraphs: [text],
    button: { label: t('notifications:emailAdminAlert.cta', PLAIN_TEXT), url: data.link },
    footer:
      postalAddress === null
        ? null
        : t('notifications:email.footerAddress', {
            postalAddress,
            ...PLAIN_TEXT,
          }),
  };
}
