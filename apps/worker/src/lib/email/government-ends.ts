import { formatDate } from '@citizenrun/shared';
import type { EmailParts, EmailTemplateData, NotificationsT } from './render.ts';
import { optOutFooterLines, unsubscribeHeaders } from './unsubscribe.ts';

type Data = EmailTemplateData['government_ends'];
type Named = NonNullable<Data['named']>;

// i18next escapes nothing: the text body is plain text and the layout escapes the HTML once. Spread
// into each call's options, so the catalog check reads only the interpolated values.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

function namedText(
  named: Named,
  locale: string,
  t: NotificationsT,
): { subject: string; paragraphs: string[] } {
  const values = {
    office: named.office,
    date: formatDate(named.endsOn, locale, 'long'),
    ...PLAIN_TEXT,
  };
  return {
    subject: named.ended
      ? t('notifications:emailGovernmentEnds.subjectEnded', values)
      : t('notifications:emailGovernmentEnds.subjectEnds', values),
    paragraphs: [
      named.ended
        ? t('notifications:governmentEnds.ended', values)
        : t('notifications:governmentEnds.ends', values),
      t('notifications:emailGovernmentEnds.source', { url: named.sourceUrl, ...PLAIN_TEXT }),
    ],
  };
}

/**
 * The email that tells a runner the government of the office has a last day (D-1111): the office,
 * the day, its source and the caution, with a button to the run plan. The generic form for a
 * private declaration names no office, day or source and links to the profile. The footer carries
 * the address, why, the unsubscribe link and the settings link.
 */
export function governmentEndsParts(data: Data, t: NotificationsT): EmailParts {
  const { named } = data;
  const { subject, paragraphs } =
    named === null
      ? {
          subject: t('notifications:emailGovernmentEnds.subjectGeneric', PLAIN_TEXT),
          paragraphs: [t('notifications:emailGovernmentEnds.genericBody', PLAIN_TEXT)],
        }
      : namedText(named, data.locale, t);
  const target =
    named === null
      ? `${data.publicUrl}/profile`
      : `${data.publicUrl}/office/${encodeURIComponent(named.slug)}/run`;
  return {
    subject,
    paragraphs: [...paragraphs, t('notifications:emailGovernmentEnds.caution', PLAIN_TEXT)],
    footer: null,
    button: { label: t('notifications:emailGovernmentEnds.cta', PLAIN_TEXT), url: target },
    footerLines: optOutFooterLines(data, t('notifications:emailGovernmentEnds.why', PLAIN_TEXT), t),
    headers: unsubscribeHeaders(data.unsubscribeUrl),
  };
}
