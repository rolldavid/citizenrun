import { BRAND, EMAIL_CODE_TTL_MS } from '@citizenrun/shared';
import type { EmailParts, EmailTemplateData, NotificationsT } from './render.ts';

const MINUTE_MS = 60_000;
// i18next escapes nothing: the text body is plain text and the layout escapes the HTML once.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

/** A sign-in code, as the API words it (L-email-code). No link and no footer. */
export function signinCodeParts(
  data: EmailTemplateData['signin_code'],
  t: NotificationsT,
): EmailParts {
  const { code } = data;
  return {
    subject: t('auth:email.code.subject', { appName: BRAND.displayName, ...PLAIN_TEXT }),
    code: { shown: code, said: t('auth:email.code.said', { code, ...PLAIN_TEXT }) },
    paragraphs: [
      t('auth:email.code.body', { minutes: EMAIL_CODE_TTL_MS / MINUTE_MS, ...PLAIN_TEXT }),
    ],
    footer: null,
  };
}
