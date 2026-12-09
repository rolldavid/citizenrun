import { signToken } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import type { FooterLine } from './layout.ts';
import type { EmailContacts, NotificationsT } from './render.ts';

/** The life of an unsubscribe token: 365 days (D-420). */
export const UNSUBSCRIBE_TOKEN_TTL_S = 31_536_000;

/** The settings keys an email's unsubscribe link turns off; nothing here signs `all` (D-420). */
export type UnsubscribeType = 'deadline_reminder' | 'deadline_changed' | 'account_notice';

/**
 * The one-click unsubscribe URL of one email: the `unsubscribe` token of the user and the email's
 * settings key, under PUBLIC_URL. The token and the URL are never logged.
 */
export function unsubscribeUrl(
  keys: KeyRing,
  publicUrl: string,
  userId: string,
  type: UnsubscribeType,
  now: Date,
): string {
  const token = signToken(
    keys,
    'unsubscribe',
    { u: userId, t: type },
    UNSUBSCRIBE_TOKEN_TTL_S,
    now,
  );
  return `${publicUrl}/unsubscribe?token=${encodeURIComponent(token)}`;
}

// i18next escapes nothing: the text body is plain text and the layout escapes the HTML once.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

/**
 * The footer of an email a user can turn off (CTL-79): the address line
 * while the postal address is known, the template's `why` sentence when it has one, the
 * unsubscribe link and the settings link.
 */
export function optOutFooterLines(
  data: { contacts: EmailContacts; publicUrl: string; unsubscribeUrl: string },
  why: string | null,
  t: NotificationsT,
): FooterLine[] {
  const { postalAddress } = data.contacts;
  const lines: FooterLine[] = [];
  if (postalAddress !== null) {
    lines.push({
      text: t('notifications:email.footerAddress', { postalAddress, ...PLAIN_TEXT }),
      url: null,
    });
  }
  if (why !== null) {
    lines.push({ text: why, url: null });
  }
  lines.push(
    {
      text: t('notifications:email.footerUnsubscribe', PLAIN_TEXT),
      url: data.unsubscribeUrl,
    },
    {
      text: t('notifications:email.footerSettings', PLAIN_TEXT),
      url: `${data.publicUrl}/settings/notifications`,
    },
  );
  return lines;
}

/** The two headers of RFC 8058 one-click unsubscribe for `url`. */
export function unsubscribeHeaders(url: string): {
  'List-Unsubscribe': string;
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click';
} {
  return {
    'List-Unsubscribe': `<${url}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}
