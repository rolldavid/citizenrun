import { assertNever, formatDate } from '@citizenrun/shared';
import type { EmailParts, EmailTemplateData, NotificationsT } from './render.ts';

type Added = EmailTemplateData['signin_method_added'];
type Removed = EmailTemplateData['signin_method_removed'];

// i18next escapes nothing: the text body is plain text and the layout escapes the HTML once. Spread
// into each call's options, so the catalog check reads only the interpolated values.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

function addedSentence(data: Added, t: NotificationsT): string {
  const date = formatDate(data.date, data.locale, 'long');
  switch (data.provider) {
    case 'apple':
      return t('notifications:emailSigninMethod.bodyApple', {
        date,
        ...PLAIN_TEXT,
      });
    case 'google':
      return t('notifications:emailSigninMethod.bodyGoogle', {
        date,
        ...PLAIN_TEXT,
      });
    case 'email':
      return t('notifications:emailSigninMethod.bodyEmail', {
        date,
        ...PLAIN_TEXT,
      });
    case 'passkey':
      return t('notifications:emailSigninMethod.bodyPasskey', {
        date,
        ...PLAIN_TEXT,
      });
    default:
      return assertNever(data.provider);
  }
}

function removedSentence(data: Removed, t: NotificationsT): string {
  const date = formatDate(data.date, data.locale, 'long');
  return data.provider === 'google'
    ? t('notifications:emailSigninMethod.removedGoogle', { date, ...PLAIN_TEXT })
    : t('notifications:emailSigninMethod.removedPasskey', { date, ...PLAIN_TEXT });
}

/**
 * The security notice sent when a sign-in method is linked to an account (D-245): the provider's
 * sentence with the date, the button "This wasn't me" (D-1251), or without one the support sentence while
 * the support address is known, and the address line while the postal address is known.
 */
export function signinMethodAddedParts(data: Added, t: NotificationsT): EmailParts {
  return noticeParts(
    data,
    t('notifications:emailSigninMethod.subject', PLAIN_TEXT),
    addedSentence(data, t),
    data.notMeUrl,
    t,
  );
}

/** The same notice when a way to sign in is taken off the account (D-1231). */
export function signinMethodRemovedParts(data: Removed, t: NotificationsT): EmailParts {
  return noticeParts(
    data,
    t('notifications:emailSigninMethod.removedSubject', PLAIN_TEXT),
    removedSentence(data, t),
    null,
    t,
  );
}

function noticeParts(
  data: Added | Removed,
  subject: string,
  sentence: string,
  notMeUrl: string | null,
  t: NotificationsT,
): EmailParts {
  const { supportEmail, postalAddress } = data.contacts;
  const paragraphs = [sentence];
  if (supportEmail !== null && notMeUrl === null) {
    paragraphs.push(
      t('notifications:emailSigninMethod.notYou', {
        supportEmail,
        ...PLAIN_TEXT,
      }),
    );
  }
  return {
    subject,
    paragraphs,
    ...(notMeUrl === null
      ? {}
      : {
          button: { label: t('notifications:emailSigninMethod.notMe', PLAIN_TEXT), url: notMeUrl },
        }),
    footer:
      postalAddress === null
        ? null
        : t('notifications:email.footerAddress', {
            postalAddress,
            ...PLAIN_TEXT,
          }),
  };
}
