import { formatDate, formatInstant } from '@citizenrun/shared';
import type { EmailParts, EmailTemplateData, NotificationsT } from './render.ts';

// i18next escapes nothing: the text body is plain text and the layout escapes the HTML once. Spread
// into each call's options, so the catalog check reads only the interpolated values.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

type NoticeData = EmailTemplateData['chats_fresh_start'];
type When = { date: string; time: string };

/** A security notice on private chats: two paragraphs, a button to the account settings and the address. */
function noticeParts(
  { at, locale, contacts: { postalAddress }, publicUrl }: NoticeData,
  t: NotificationsT,
  words: (when: When) => Pick<EmailParts, 'subject' | 'paragraphs'> & { cta: string },
): EmailParts {
  const { subject, paragraphs, cta } = words({
    date: formatDate(at.slice(0, 10), locale, 'long'),
    time: formatInstant(at, 'UTC', locale, 'time'),
  });
  return {
    subject,
    paragraphs,
    button: { label: cta, url: `${publicUrl}/settings/account` },
    footer:
      postalAddress === null
        ? null
        : t('notifications:email.footerAddress', { postalAddress, ...PLAIN_TEXT }),
  };
}

/**
 * The security notice after a fresh start of private chats, which ended every other device of the
 * account (D-1208): when it was, what to do if it was somebody else, and a button to the account
 * settings. It names no device, and nobody can turn it off.
 */
export function chatsFreshStartParts(data: NoticeData, t: NotificationsT): EmailParts {
  return noticeParts(data, t, ({ date, time }) => ({
    subject: t('notifications:emailChatsFreshStart.subject', PLAIN_TEXT),
    paragraphs: [
      t('notifications:emailChatsFreshStart.when', { date, time, ...PLAIN_TEXT }),
      t('notifications:emailChatsFreshStart.notYou', PLAIN_TEXT),
    ],
    cta: t('notifications:emailChatsFreshStart.cta', PLAIN_TEXT),
  }));
}

/** The same after a device came back to the private chats with a passkey (D-1236). */
export function chatsReturnedParts(data: NoticeData, t: NotificationsT): EmailParts {
  return noticeParts(data, t, ({ date, time }) => ({
    subject: t('notifications:emailChatsReturned.subject', PLAIN_TEXT),
    paragraphs: [
      t('notifications:emailChatsReturned.when', { date, time, ...PLAIN_TEXT }),
      t('notifications:emailChatsReturned.notYou', PLAIN_TEXT),
    ],
    cta: t('notifications:emailChatsReturned.cta', PLAIN_TEXT),
  }));
}

/** The same after the copy that brings private chats back was set aside (D-1224), without a fresh start. */
export function chatsCopyAsideParts(data: NoticeData, t: NotificationsT): EmailParts {
  return noticeParts(data, t, ({ date, time }) => ({
    subject: t('notifications:emailChatsCopyAside.subject', PLAIN_TEXT),
    paragraphs: [
      t('notifications:emailChatsCopyAside.when', { date, time, ...PLAIN_TEXT }),
      t('notifications:emailChatsCopyAside.notYou', PLAIN_TEXT),
    ],
    cta: t('notifications:emailChatsCopyAside.cta', PLAIN_TEXT),
  }));
}
