import { formatDate, formatLocalTime } from '@citizenrun/shared';
import type { TFunction as FormatT } from '@citizenrun/shared';
import type { EmailParts, EmailTemplateData, NotificationsT } from './render.ts';
import { optOutFooterLines, unsubscribeHeaders } from './unsubscribe.ts';

type Data = EmailTemplateData['deadline_reminder'];
type Named = NonNullable<Data['named']>;
type Track = NonNullable<Named['track']>;

// i18next escapes nothing: the text body is plain text and the layout escapes the HTML once. Spread
// into each call's options, so the catalog check reads only the interpolated values.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

// The shared formatters take a plain translate function; their keys are the common namespace's
// (L-format-local-time), read in the same locale and left unescaped like every other text here.
function formatT(t: NotificationsT): FormatT {
  const loose = t as unknown as (key: string, options: Readonly<Record<string, unknown>>) => string;
  return (key, vars) => loose(key, { ...vars, ...PLAIN_TEXT });
}

function confidenceSentence(track: Track, t: NotificationsT): string {
  switch (track.confidence) {
    case 'high':
      return t('notifications:emailDeadlineReminder.confidenceHigh', PLAIN_TEXT);
    case 'medium':
      return t('notifications:emailDeadlineReminder.confidenceMedium', PLAIN_TEXT);
    case 'low':
      return t('notifications:emailDeadlineReminder.confidenceLow', PLAIN_TEXT);
  }
}

function namedSubject(named: Named, days: number, t: NotificationsT): string {
  const office = named.office;
  return days === 0
    ? t('notifications:emailDeadlineReminder.subjectToday', { office, ...PLAIN_TEXT })
    : t('notifications:emailDeadlineReminder.subject', { office, count: days, ...PLAIN_TEXT });
}

function unsettledSubject(named: Named | null, t: NotificationsT): string {
  return named === null
    ? t('notifications:emailDeadlineReminder.subjectUnsettledGeneric', PLAIN_TEXT)
    : t('notifications:emailDeadlineReminder.subjectUnsettled', {
        office: named.office,
        ...PLAIN_TEXT,
      });
}

// The date, the closing time only when it is sourced (LR-2), the confidence and source of the
// selected track when there is one, and the caution sentence (D-515).
function namedParagraphs(named: Named, locale: string, t: NotificationsT): string[] {
  const paragraphs: string[] = [
    t('notifications:emailDeadlineReminder.date', {
      date: formatDate(named.closesOn, locale, 'long'),
      ...PLAIN_TEXT,
    }),
    named.closesTime === null
      ? t('notifications:emailDeadlineReminder.timeUnknown', PLAIN_TEXT)
      : t('notifications:emailDeadlineReminder.time', {
          time: formatLocalTime(named.closesTime, named.timezone, formatT(t)),
          ...PLAIN_TEXT,
        }),
  ];
  if (named.track !== null) {
    paragraphs.push(confidenceSentence(named.track, t));
    if (named.track.sourceUrl !== null) {
      paragraphs.push(
        t('notifications:emailDeadlineReminder.source', {
          url: named.track.sourceUrl,
          ...PLAIN_TEXT,
        }),
      );
    }
  }
  paragraphs.push(t('notifications:emailDeadlineReminder.caution', PLAIN_TEXT));
  return paragraphs;
}

/**
 * The opt-in filing-deadline reminder: the office, the date, the closing time or that it
 * is not known, the confidence, the source and the caution, with a button to the run plan. The
 * generic form for a private declaration names no office, slug or date and links to the profile. Where
 * sources differ on the day, that it is not settled, and no day.
 * The footer carries the address, why, the unsubscribe link and the settings link.
 */
export function deadlineReminderParts(data: Data, t: NotificationsT): EmailParts {
  const { named, unsettled } = data;
  const subject = unsettled
    ? unsettledSubject(named, t)
    : named === null
      ? t('notifications:emailDeadlineReminder.subjectGeneric', {
          count: data.days,
          ...PLAIN_TEXT,
        })
      : namedSubject(named, data.days, t);
  const paragraphs = unsettled
    ? [t('notifications:emailDeadlineReminder.unsettledBody', PLAIN_TEXT)]
    : named === null
      ? [
          t('notifications:emailDeadlineReminder.genericBody', PLAIN_TEXT),
          t('notifications:emailDeadlineReminder.caution', PLAIN_TEXT),
        ]
      : namedParagraphs(named, data.locale, t);
  const target =
    named === null
      ? `${data.publicUrl}/profile`
      : `${data.publicUrl}/office/${encodeURIComponent(named.slug)}/run`;
  return {
    subject,
    paragraphs,
    footer: null,
    button: { label: t('notifications:emailDeadlineReminder.cta', PLAIN_TEXT), url: target },
    footerLines: optOutFooterLines(
      data,
      t('notifications:emailDeadlineReminder.why', PLAIN_TEXT),
      t,
    ),
    headers: unsubscribeHeaders(data.unsubscribeUrl),
  };
}
