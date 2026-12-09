import { assertNever } from '@citizenrun/shared';
import type { SuspendedReason } from '@citizenrun/shared';
import type { EmailParts, EmailTemplateData, NotificationsT } from './render.ts';
import { optOutFooterLines, unsubscribeHeaders } from './unsubscribe.ts';

type Data = EmailTemplateData['account_notice'];

// i18next escapes nothing: the text body is plain text and the layout escapes the HTML once. Spread
// into each call's options, so the catalog check reads only the interpolated values.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

// A suspension's sentence by its reason, naming the address to appeal to; null reads as `other`.
// One explicit key per reason, so the catalog check sees every key read.
function suspendedSentence(
  reason: SuspendedReason | null,
  supportEmail: string,
  t: NotificationsT,
): string {
  const values = { supportEmail, ...PLAIN_TEXT };
  const named = reason ?? 'other';
  switch (named) {
    case 'content_policy':
      return t('notifications:accountNotice.suspendedContentPolicy', values);
    case 'spam':
      return t('notifications:accountNotice.suspendedSpam', values);
    case 'impersonation':
      return t('notifications:accountNotice.suspendedImpersonation', values);
    case 'copyright':
      return t('notifications:accountNotice.suspendedCopyright', values);
    case 'under_18':
      return t('notifications:accountNotice.suspendedUnder18', values);
    case 'legal':
      return t('notifications:accountNotice.suspendedLegal', values);
    case 'other':
      return t('notifications:accountNotice.suspendedOther', values);
    default:
      return assertNever(named);
  }
}

/**
 * The email of an account notice a user can turn off (`account_notice`, kinds `suspended` and
 * `restored`): the subject of the kind, the notice's one sentence, and the footer of an opt-out-able
 * email (address, unsubscribe link and settings link) with both unsubscribe headers. A suspension
 * names the support address, so it is never rendered while that address is not known: RangeError.
 */
export function accountNoticeParts(data: Data, t: NotificationsT): EmailParts {
  let subject: string;
  let sentence: string;
  if (data.notice === 'suspended') {
    const { supportEmail } = data.contacts;
    if (supportEmail === null) {
      throw new RangeError('A suspension email names the support address.');
    }
    subject = t('notifications:emailAccountNotice.subjectSuspended', PLAIN_TEXT);
    sentence = suspendedSentence(data.suspendedReason, supportEmail, t);
  } else {
    subject = t('notifications:emailAccountNotice.subjectRestored', PLAIN_TEXT);
    sentence = t('notifications:accountNotice.restored', PLAIN_TEXT);
  }
  return {
    subject,
    paragraphs: [sentence],
    footer: null,
    footerLines: optOutFooterLines(data, null, t),
    headers: unsubscribeHeaders(data.unsubscribeUrl),
  };
}
