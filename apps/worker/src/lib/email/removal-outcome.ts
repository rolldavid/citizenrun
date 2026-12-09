import type { EmailParts, EmailTemplateData, NotificationsT } from './render.ts';

type Data = EmailTemplateData['removal_outcome'];

// i18next escapes nothing: the text body is plain text and the layout escapes the HTML once. Spread
// into each call's options, so the catalog check reads only the interpolated values.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

/**
 * The decision on a removal request, to the requester, who has no account: the request's number
 * in the subject and the upheld or rejected sentence. The footer is the address line while the
 * postal address is known; no unsubscribe, since the requester cannot turn it off.
 */
export function removalOutcomeParts(data: Data, t: NotificationsT): EmailParts {
  const number = String(data.number);
  const { postalAddress } = data.contacts;
  return {
    subject: t('notifications:emailRemovalOutcome.subject', { number, ...PLAIN_TEXT }),
    paragraphs: [
      data.outcome === 'upheld'
        ? t('notifications:emailRemovalOutcome.upheld', { number, ...PLAIN_TEXT })
        : t('notifications:emailRemovalOutcome.rejected', { number, ...PLAIN_TEXT }),
    ],
    footer:
      postalAddress === null
        ? null
        : t('notifications:email.footerAddress', { postalAddress, ...PLAIN_TEXT }),
  };
}
