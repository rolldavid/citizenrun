import { BRAND, formatDate, newId } from '@citizenrun/shared';
import type { Mailer } from '@citizenrun/shared';
import { emailPage, translatorFor } from './email-page.ts';
import type { EmailBlock } from './email-page.ts';

// The text body is plain text and the page escapes the HTML once.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

/** The brand's public contacts; each is null until the brand file holds it. */
type Contacts = { supportEmail: string | null; postalAddress: string | null };

/**
 * The last email to an address that leaves its account (D-1231). It goes before the address does, so
 * it says that this is happening, not that it has happened.
 */
export function renderEmailRemoved(input: {
  locale: string;
  now: Date;
  /** When a passkey was added to the account a short while before, or null. */
  passkeyAddedAt: Date | null;
  contacts: Contacts;
}): {
  subject: string;
  text: string;
  html: string;
} {
  const { locale } = input;
  const { supportEmail, postalAddress } = input.contacts;
  const t = translatorFor(locale);
  const subject = t('notifications:emailSigninMethod.removingSubject', PLAIN_TEXT);
  const dayOf = (at: Date): string => formatDate(at.toISOString().slice(0, 10), locale, 'long');
  const date = dayOf(input.now);
  const blocks: EmailBlock[] = [
    {
      style: 'paragraph',
      text: t('notifications:emailSigninMethod.removingEmail', { date, ...PLAIN_TEXT }),
    },
  ];
  if (input.passkeyAddedAt !== null) {
    const addedOn = dayOf(input.passkeyAddedAt);
    blocks.push({
      style: 'paragraph',
      text: t('notifications:emailSigninMethod.bodyPasskey', { date: addedOn, ...PLAIN_TEXT }),
    });
  }
  if (supportEmail !== null) {
    blocks.push({
      style: 'paragraph',
      text: t('notifications:emailSigninMethod.notYou', { supportEmail, ...PLAIN_TEXT }),
    });
  }
  if (postalAddress !== null) {
    blocks.push({
      style: 'footer',
      text: t('notifications:email.footerAddress', { postalAddress, ...PLAIN_TEXT }),
    });
  }
  return {
    subject,
    text: `${[subject, ...blocks.map((block) => block.text)].join('\n\n')}\n`,
    html: emailPage({ locale, appName: BRAND.displayName, subject, blocks }),
  };
}

/** Sends it. The address is in this call alone: no row, no job and no log line holds it. */
export async function sendEmailRemoved(
  mailer: Mailer,
  input: { to: string; locale: string; now: Date; passkeyAddedAt: Date | null },
): Promise<void> {
  const { to, ...said } = input;
  const contacts: Contacts = BRAND.contacts;
  const { supportEmail } = contacts;
  await mailer.sendEmail({
    to,
    ...renderEmailRemoved({ ...said, contacts }),
    idempotencyKey: `email-removed:${newId()}`,
    ...(supportEmail === null ? {} : { replyTo: supportEmail }),
  });
}
