import { BRAND, formatDate, newId } from '@citizenrun/shared';
import type { Mailer } from '@citizenrun/shared';
import { emailPage, translatorFor } from './email-page.ts';
import type { EmailBlock } from './email-page.ts';

// The text body is plain text and the page escapes the HTML once.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

/** The brand's public contacts; each is null until the brand file holds it. */
type Contacts = { supportEmail: string | null; postalAddress: string | null };

/** The last email to an address taken off an account (D-1231), in the words of the other sign-in notices. */
export function renderEmailRemoved(input: { locale: string; now: Date; contacts: Contacts }): {
  subject: string;
  text: string;
  html: string;
} {
  const { locale } = input;
  const { supportEmail, postalAddress } = input.contacts;
  const t = translatorFor(locale);
  const subject = t('notifications:emailSigninMethod.removedSubject', PLAIN_TEXT);
  const date = formatDate(input.now.toISOString().slice(0, 10), locale, 'long');
  const blocks: EmailBlock[] = [
    {
      style: 'paragraph',
      text: t('notifications:emailSigninMethod.removedEmail', { date, ...PLAIN_TEXT }),
    },
  ];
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
  input: { to: string; locale: string; now: Date },
): Promise<void> {
  const contacts: Contacts = BRAND.contacts;
  const { supportEmail } = contacts;
  await mailer.sendEmail({
    to: input.to,
    ...renderEmailRemoved({ locale: input.locale, now: input.now, contacts }),
    idempotencyKey: `email-removed:${newId()}`,
    ...(supportEmail === null ? {} : { replyTo: supportEmail }),
  });
}
