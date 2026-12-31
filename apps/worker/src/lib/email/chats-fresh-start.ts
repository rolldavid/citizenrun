import { formatDate, formatInstant } from '@citizenrun/shared';
import type { EmailParts, EmailTemplateData, NotificationsT } from './render.ts';

// i18next escapes nothing: the text body is plain text and the layout escapes the HTML once. Spread
// into each call's options, so the catalog check reads only the interpolated values.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

/**
 * The security notice after a fresh start of private chats, which ended every other device of the
 * account (D-1208): when it was, what to do if it was somebody else, and a button to the account
 * settings. It names no device, and nobody can turn it off.
 */
export function chatsFreshStartParts(
  data: EmailTemplateData['chats_fresh_start'],
  t: NotificationsT,
): EmailParts {
  const { at, locale, contacts, publicUrl } = data;
  const { postalAddress } = contacts;
  const date = formatDate(at.slice(0, 10), locale, 'long');
  const time = formatInstant(at, 'UTC', locale, 'time');
  return {
    subject: t('notifications:emailChatsFreshStart.subject', PLAIN_TEXT),
    paragraphs: [
      t('notifications:emailChatsFreshStart.when', { date, time, ...PLAIN_TEXT }),
      t('notifications:emailChatsFreshStart.notYou', PLAIN_TEXT),
    ],
    button: {
      label: t('notifications:emailChatsFreshStart.cta', PLAIN_TEXT),
      url: `${publicUrl}/settings/account`,
    },
    footer:
      postalAddress === null
        ? null
        : t('notifications:email.footerAddress', { postalAddress, ...PLAIN_TEXT }),
  };
}
