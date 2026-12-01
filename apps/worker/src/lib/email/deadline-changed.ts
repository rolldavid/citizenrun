import type { DeadlineChangeField } from '@citizenrun/shared';
import type { EmailParts, EmailTemplateData, NotificationsT } from './render.ts';
import { optOutFooterLines, unsubscribeHeaders } from './unsubscribe.ts';

type Data = EmailTemplateData['deadline_changed'];

// i18next escapes nothing: the text body is plain text and the layout escapes the HTML once. Spread
// into each call's options, so the catalog check reads only the interpolated values.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

// One whole sentence per field, never a sentence joined from field names. Each
// entry reads its key literally, so the catalog check sees every key read.
const FIELD_SENTENCES = {
  election_date: (t: NotificationsT) =>
    t('notifications:emailDeadlineChanged.changedElectionDate', PLAIN_TEXT),
  opens_on: (t: NotificationsT) =>
    t('notifications:emailDeadlineChanged.changedOpensOn', PLAIN_TEXT),
  closes_on: (t: NotificationsT) =>
    t('notifications:emailDeadlineChanged.changedClosesOn', PLAIN_TEXT),
  closes_time: (t: NotificationsT) =>
    t('notifications:emailDeadlineChanged.changedClosesTime', PLAIN_TEXT),
  petition_opens: (t: NotificationsT) =>
    t('notifications:emailDeadlineChanged.changedPetitionOpens', PLAIN_TEXT),
  petition_due: (t: NotificationsT) =>
    t('notifications:emailDeadlineChanged.changedPetitionDue', PLAIN_TEXT),
  fee_cents: (t: NotificationsT) =>
    t('notifications:emailDeadlineChanged.changedFeeCents', PLAIN_TEXT),
  signatures: (t: NotificationsT) =>
    t('notifications:emailDeadlineChanged.changedSignatures', PLAIN_TEXT),
  where_to_file: (t: NotificationsT) =>
    t('notifications:emailDeadlineChanged.changedWhereToFile', PLAIN_TEXT),
  eligibility: (t: NotificationsT) =>
    t('notifications:emailDeadlineChanged.changedEligibility', PLAIN_TEXT),
  form_status: (t: NotificationsT) =>
    t('notifications:emailDeadlineChanged.changedFormStatus', PLAIN_TEXT),
} as const satisfies Record<DeadlineChangeField, (t: NotificationsT) => string>;

/**
 * The "deadline or requirement changed" email: the office, one sentence per changed field
 * in the payload's order, and the caution, with a button to the run plan. The generic form for a
 * private declaration names no office and links to the profile (R-113). It names no party or
 * ballot line (R-115). The footer carries the address, why, the unsubscribe link and the settings
 * link.
 */
export function deadlineChangedParts(data: Data, t: NotificationsT): EmailParts {
  const { named } = data;
  const subject =
    named === null
      ? t('notifications:emailDeadlineChanged.subjectGeneric', PLAIN_TEXT)
      : t('notifications:emailDeadlineChanged.subject', { office: named.office, ...PLAIN_TEXT });
  const intro =
    named === null
      ? t('notifications:emailDeadlineChanged.introGeneric', PLAIN_TEXT)
      : t('notifications:emailDeadlineChanged.intro', { office: named.office, ...PLAIN_TEXT });
  const target =
    named === null
      ? `${data.publicUrl}/profile`
      : `${data.publicUrl}/office/${encodeURIComponent(named.slug)}/run`;
  return {
    subject,
    paragraphs: [
      intro,
      ...data.fields.map((field) => FIELD_SENTENCES[field](t)),
      t('notifications:emailDeadlineChanged.caution', PLAIN_TEXT),
    ],
    footer: null,
    button: { label: t('notifications:emailDeadlineChanged.cta', PLAIN_TEXT), url: target },
    footerLines: optOutFooterLines(
      data,
      t('notifications:emailDeadlineChanged.why', PLAIN_TEXT),
      t,
    ),
    headers: unsubscribeHeaders(data.unsubscribeUrl),
  };
}
