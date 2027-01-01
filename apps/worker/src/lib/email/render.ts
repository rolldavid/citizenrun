import { assertNever } from '@citizenrun/shared';
import type {
  AdminAlertKind,
  DeadlineChangeField,
  EmailMessage,
  SuspendedReason,
} from '@citizenrun/shared';
import { accountDeletedParts } from './account-deleted.ts';
import { accountNoticeParts } from './account-notice.ts';
import { adminAlertParts } from './admin-alert.ts';
import {
  chatsCopyAsideParts,
  chatsFreshStartParts,
  chatsReturnedParts,
} from './chats-fresh-start.ts';
import { deadlineChangedParts } from './deadline-changed.ts';
import { deadlineReminderParts } from './deadline-reminder.ts';
import { governmentEndsParts } from './government-ends.ts';
import { renderLayout, renderLayoutText } from './layout.ts';
import type { FooterLine, LayoutInput } from './layout.ts';
import type { RenderedEmail, TFunction } from './ops-alert.ts';
import { removalOutcomeParts } from './removal-outcome.ts';
import { signinCodeParts } from './signin-code.ts';
import { signinMethodAddedParts, signinMethodRemovedParts } from './signin-method-added.ts';

/** The translate function a user email is rendered with, for the recipient's locale. */
export type NotificationsT = TFunction;

/** The brand's public contacts; null while the owner has not given one. */
export type EmailContacts = { supportEmail: string | null; postalAddress: string | null };

/**
 * What each user email template is rendered from. `date` and `closesOn` are YYYY-MM-DD calendar
 * dates, `closesTime` an `HH:MM` local time. A deadline email's `named` is null for the generic
 * form of a private declaration.
 */
export type EmailTemplateData = {
  signin_code: { code: string; locale: string; contacts: EmailContacts };
  signin_method_added: {
    provider: 'email' | 'apple' | 'google' | 'passkey';
    /** The link "This wasn't me" of a way that is not the address itself. */
    notMeUrl: string | null;
    date: string;
    locale: string;
    contacts: EmailContacts;
  };
  signin_method_removed: {
    provider: 'google' | 'passkey';
    date: string;
    locale: string;
    contacts: EmailContacts;
  };
  // `at` is the instant of the start, in ISO form.
  chats_fresh_start: { at: string; locale: string; contacts: EmailContacts; publicUrl: string };
  chats_copy_aside: { at: string; locale: string; contacts: EmailContacts; publicUrl: string };
  chats_returned: { at: string; locale: string; contacts: EmailContacts; publicUrl: string };
  account_deleted: { locale: string; contacts: EmailContacts };
  deadline_reminder: {
    locale: string;
    contacts: EmailContacts;
    publicUrl: string;
    unsubscribeUrl: string;
    days: number;
    /** Sources differ on the day: the email says so and names none. */
    unsettled: boolean;
    named: {
      office: string;
      slug: string;
      closesOn: string;
      closesTime: string | null;
      timezone: string | null;
    } | null;
  };
  deadline_changed: {
    locale: string;
    contacts: EmailContacts;
    publicUrl: string;
    unsubscribeUrl: string;
    named: { office: string; slug: string } | null;
    fields: readonly DeadlineChangeField[];
  };
  government_ends: {
    locale: string;
    contacts: EmailContacts;
    publicUrl: string;
    unsubscribeUrl: string;
    named: {
      office: string;
      slug: string;
      endsOn: string;
      /** The last day has come in the zone of the office. */
      ended: boolean;
    } | null;
  };
  // `link` is ADMIN_URL followed by the item's admin path.
  admin_alert: { locale: string; contacts: EmailContacts; kind: AdminAlertKind; link: string };
  // The two notices that are emailed; `suspendedReason` is read at send time.
  account_notice: {
    locale: string;
    contacts: EmailContacts;
    publicUrl: string;
    unsubscribeUrl: string;
    notice: 'suspended' | 'restored';
    suspendedReason: SuspendedReason | null;
  };
  // In English: the requester has no account (04 J-notify.email).
  removal_outcome: {
    locale: string;
    contacts: EmailContacts;
    number: number;
    outcome: 'upheld' | 'rejected';
  };
};

export type EmailTemplate = keyof EmailTemplateData;

/**
 * A user email's text before layout: its subject, its paragraphs and the footer line, or null. An
 * email a user can turn off also has its button, its footer lines (in place of `footer`) and its
 * unsubscribe headers.
 */
export type EmailParts = {
  subject: string;
  paragraphs: readonly string[];
  footer: string | null;
  button?: { label: string; url: string };
  code?: { shown: string; said: string };
  footerLines?: readonly FooterLine[];
  headers?: Record<string, string>;
};

/** A rendered user email: an ops alert's parts and the message headers, null when it has none. */
export type RenderedUserEmail = RenderedEmail & { headers: Record<string, string> | null };

function partsOf<T extends EmailTemplate>(
  template: T,
  data: EmailTemplateData[T],
  t: NotificationsT,
): EmailParts {
  const name: EmailTemplate = template;
  switch (name) {
    case 'signin_code':
      return signinCodeParts(data as EmailTemplateData['signin_code'], t); // T is this member here
    case 'signin_method_added':
      return signinMethodAddedParts(data as EmailTemplateData['signin_method_added'], t); // T is this member here
    case 'signin_method_removed':
      return signinMethodRemovedParts(data as EmailTemplateData['signin_method_removed'], t); // T is this member here
    case 'chats_fresh_start':
      return chatsFreshStartParts(data as EmailTemplateData['chats_fresh_start'], t); // T is this member here
    case 'chats_copy_aside':
      return chatsCopyAsideParts(data as EmailTemplateData['chats_copy_aside'], t); // T is this member here
    case 'chats_returned':
      return chatsReturnedParts(data as EmailTemplateData['chats_returned'], t); // T is this member here
    case 'account_deleted':
      // Every template's data holds the locale and the contacts, all this one reads.
      return accountDeletedParts(data, t);
    case 'deadline_reminder':
      return deadlineReminderParts(data as EmailTemplateData['deadline_reminder'], t); // T is this member here
    case 'deadline_changed':
      return deadlineChangedParts(data as EmailTemplateData['deadline_changed'], t); // T is this member here
    case 'government_ends':
      return governmentEndsParts(data as EmailTemplateData['government_ends'], t); // T is this member here
    case 'admin_alert':
      return adminAlertParts(data as EmailTemplateData['admin_alert'], t); // T is this member here
    case 'account_notice':
      return accountNoticeParts(data as EmailTemplateData['account_notice'], t); // T is this member here
    case 'removal_outcome':
      return removalOutcomeParts(data as EmailTemplateData['removal_outcome'], t); // T is this member here
    default:
      return assertNever(name);
  }
}

/**
 * One user email in the recipient's language: the subject, a plain-text body (the subject, then
 * each paragraph, the button and the footer, separated by blank lines) and the HTML of the one
 * layout, which escapes every text once. Only an email a user can turn off has headers: the
 * unsubscribe link and both unsubscribe headers (CTL-79, D-420).
 */
export function renderEmail<T extends EmailTemplate>(
  template: T,
  data: EmailTemplateData[T],
  t: NotificationsT,
): RenderedUserEmail {
  const parts = partsOf(template, data, t);
  const layout: LayoutInput = {
    title: parts.subject,
    heading: parts.subject,
    paragraphs: parts.paragraphs,
    footer: parts.footer,
    lang: data.locale,
    ...(parts.button === undefined ? {} : { button: parts.button }),
    ...(parts.code === undefined ? {} : { code: parts.code }),
    ...(parts.footerLines === undefined ? {} : { footerLines: parts.footerLines }),
  };
  return {
    subject: parts.subject,
    text: renderLayoutText(layout),
    html: renderLayout(layout),
    headers: parts.headers ?? null,
  };
}

/**
 * The message for `sendEmail`: the job id as the idempotency key (D-246), the support address as
 * the reply address, left out while it is not known, and the headers only when the email has them.
 */
export function toEmailMessage(
  rendered: RenderedUserEmail,
  args: { to: string; jobId: string; contacts: EmailContacts },
): EmailMessage {
  const { supportEmail } = args.contacts;
  return {
    to: args.to,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
    idempotencyKey: `job:${args.jobId}`,
    ...(supportEmail === null ? {} : { replyTo: supportEmail }),
    ...(rendered.headers === null ? {} : { headers: rendered.headers }),
  };
}
