import { AdminAlertTargetSchema, notifications, users } from '@citizenrun/db';
import {
  BRAND,
  LIMITS,
  assertNever,
  createI18n,
  daysUntil,
  resolveNotificationSetting,
  usesGenericAlert,
} from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { adminAlertPath } from '../../lib/email/admin-alert.ts';
import { renderEmail, toEmailMessage } from '../../lib/email/render.ts';
import type { EmailContacts, NotificationsT, RenderedUserEmail } from '../../lib/email/render.ts';
import { unsubscribeUrl } from '../../lib/email/unsubscribe.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError, errorClassOf } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { countUserEmail } from './email-cap.ts';
import { loadDeadlineEmailFacts } from './email-data.ts';
import type { DeadlineEmailFacts } from './email-data.ts';

type EmailPayload = JobPayload<'notify.email'>;
type SigninMethodAdded = Extract<EmailPayload, { template: 'signin_method_added' }>;
type DeadlineEmail = Extract<EmailPayload, { template: 'deadline_reminder' | 'deadline_changed' }>;
type AdminAlertEmail = Extract<EmailPayload, { template: 'admin_alert' }>;

/** Why an email was not sent; logged as `email.skipped`. */
type SkipReason =
  | 'no_user'
  | 'no_notification'
  | 'no_address'
  | 'email_status'
  | 'not_active'
  | 'opted_out'
  | 'no_postal_address'
  | 'not_declared'
  | 'deadline_passed'
  | 'declaration_ended'
  | 'cap'
  | 'template_not_built';

// One instance per process, made on first use: importing this file starts nothing.
let i18n: ReturnType<typeof createI18n> | null = null;

// The notifications text in the recipient's locale; a locale with no catalog falls back to English.
function translatorFor(locale: string): NotificationsT {
  i18n ??= createI18n({ lng: 'en' });
  return i18n.getFixedT(locale);
}

// The brand's public contacts, from the brand module; each is null until the brand file holds it.
function brandContacts(): EmailContacts {
  return {
    supportEmail: BRAND.contacts.supportEmail,
    postalAddress: BRAND.contacts.postalAddress,
  };
}

/** The user an email goes to, or why it is not sent. */
type Recipient = { skip: SkipReason } | { skip: null; userId: string; to: string; locale: string };

// Skips, in order: no row, no address, a bounced or complained address, an account not active.
async function loadRecipient(ctx: JobContext, userId: string): Promise<Recipient> {
  const [user] = await ctx.db
    .select({
      email: users.email,
      emailStatus: users.emailStatus,
      status: users.status,
      locale: users.locale,
    })
    .from(users)
    .where(eq(users.id, userId));
  if (user === undefined) {
    return { skip: 'no_user' };
  }
  if (user.email === null) {
    return { skip: 'no_address' };
  }
  if (user.emailStatus !== 'ok') {
    return { skip: 'email_status' };
  }
  if (user.status !== 'active') {
    return { skip: 'not_active' };
  }
  return { skip: null, userId, to: user.email, locale: user.locale };
}

// Sends one rendered email. A refusal is logged as `email.failed` and completes the job; an outage
// throws so the job retries. Never logs the address, the subject, the body, a token or a URL.
async function deliver(
  ctx: JobContext,
  template: EmailPayload['template'],
  rendered: RenderedUserEmail,
  to: string,
  contacts: EmailContacts,
): Promise<void> {
  try {
    await ctx.mailer.sendEmail(toEmailMessage(rendered, { to, jobId: ctx.job.id, contacts }));
  } catch (error) {
    if (error instanceof PermanentJobError) {
      ctx.log.error('email.failed', { template, errorClass: errorClassOf(error) });
      return;
    }
    throw error;
  }
  ctx.log.info('email.sent', { template });
}

async function sendSigninMethodAdded(payload: SigninMethodAdded, ctx: JobContext): Promise<void> {
  const { template } = payload;
  const recipient = await loadRecipient(ctx, payload.userId);
  if (recipient.skip !== null) {
    ctx.log.info('email.skipped', { template, reason: recipient.skip });
    return;
  }

  // A security notice: counted in the daily cap, never skipped by it (D-246).
  await countUserEmail(ctx.db, recipient.userId, ctx.now());

  const contacts = brandContacts();
  // The UTC day the job was created, which is the day the method was linked.
  const rendered = renderEmail(
    'signin_method_added',
    {
      provider: payload.provider,
      date: ctx.job.createdOn.toISOString().slice(0, 10),
      locale: recipient.locale,
      contacts,
    },
    translatorFor(recipient.locale),
  );
  await deliver(ctx, template, rendered, recipient.to, contacts);
}

/** The checks before a deadline email is counted: a skip reason, or the whole days left. */
type DeadlineCheck = { skip: SkipReason } | { skip: null; to: string; days: number };

// The skips of J-notify.email steps 2 and 3, in order. Every one comes before the cap, so a
// skipped email never uses it, and the postal address is checked before anything is rendered.
function checkDeadlineEmail(
  template: DeadlineEmail['template'],
  facts: DeadlineEmailFacts,
  contacts: EmailContacts,
  now: Date,
): DeadlineCheck {
  const { user } = facts;
  if (user.email === null) {
    return { skip: 'no_address' };
  }
  if (user.emailStatus !== 'ok') {
    return { skip: 'email_status' };
  }
  if (user.status !== 'active') {
    return { skip: 'not_active' };
  }
  if (!resolveNotificationSetting(user.notificationSettings, template, 'email')) {
    return { skip: 'opted_out' };
  }
  if (contacts.postalAddress === null) {
    return { skip: 'no_postal_address' };
  }
  if (template === 'deadline_changed') {
    return facts.declaration?.isOpen === true
      ? { skip: null, to: user.email, days: 0 }
      : { skip: 'declaration_ended' };
  }
  // Email is for declared offices only.
  if (facts.declaration?.isOpen !== true || facts.reminder === null) {
    return { skip: 'not_declared' };
  }
  const days = daysUntil(facts.reminder.closesOn, facts.office.timezone, now);
  return days < 0 ? { skip: 'deadline_passed' } : { skip: null, to: user.email, days };
}

// The email of the template, generic for a private declaration whose alerts do not name the
// office.
function renderDeadlineEmail(
  payload: DeadlineEmail,
  facts: DeadlineEmailFacts,
  base: { locale: string; contacts: EmailContacts; publicUrl: string; unsubscribeUrl: string },
  days: number,
): RenderedUserEmail {
  const { declaration, office, reminder } = facts;
  const generic = usesGenericAlert(
    declaration === null
      ? null
      : { isPublic: declaration.isPublic, nameInAlerts: declaration.nameInAlerts },
  );
  const t = translatorFor(base.locale);
  if (payload.template === 'deadline_changed') {
    return renderEmail(
      'deadline_changed',
      {
        ...base,
        named: generic ? null : { office: office.title, slug: office.slug },
        fields: payload.fields,
      },
      t,
    );
  }
  return renderEmail(
    'deadline_reminder',
    {
      ...base,
      days,
      named:
        generic || reminder === null
          ? null
          : {
              office: office.title,
              slug: office.slug,
              closesOn: reminder.closesOn,
              closesTime: reminder.closesTime,
              timezone: office.timezone,
              track: facts.track,
            },
    },
    t,
  );
}

async function sendDeadlineEmail(payload: DeadlineEmail, ctx: JobContext): Promise<void> {
  const { template } = payload;
  const now = ctx.now();
  const skip = (reason: SkipReason): void => {
    ctx.log.info('email.skipped', { template, reason });
  };

  const facts = await loadDeadlineEmailFacts(ctx.db, payload.notificationId, template);
  if (facts === null) {
    skip('no_notification');
    return;
  }
  const contacts = brandContacts();
  const check = checkDeadlineEmail(template, facts, contacts, now);
  if (check.skip !== null) {
    skip(check.skip);
    return;
  }

  // At most 5 reminder and notice emails a UTC day to one user (D-246): the count includes this one.
  const count = await countUserEmail(ctx.db, facts.userId, now);
  if (count > LIMITS.reminderEmailsPerDay) {
    skip('cap');
    return;
  }

  const rendered = renderDeadlineEmail(
    payload,
    facts,
    {
      locale: facts.user.locale,
      contacts,
      publicUrl: ctx.env.PUBLIC_URL,
      unsubscribeUrl: unsubscribeUrl(ctx.keys, ctx.env.PUBLIC_URL, facts.userId, template, now),
    },
    check.days,
  );
  await deliver(ctx, template, rendered, check.to, contacts);
}

// An admin alert (D-801): the notification's recipient, never skipped by settings or counted in the
// cap, with one link to ADMIN_URL followed by the item's admin path.
async function sendAdminAlert(payload: AdminAlertEmail, ctx: JobContext): Promise<void> {
  const { template } = payload;
  const [row] = await ctx.db
    .select({
      userId: notifications.userId,
      type: notifications.type,
      target: notifications.target,
    })
    .from(notifications)
    .where(eq(notifications.id, payload.notificationId));
  const target = row?.type === 'admin_alert' ? AdminAlertTargetSchema.safeParse(row.target) : null;
  if (row === undefined || target === null || !target.success) {
    ctx.log.info('email.skipped', { template, reason: 'no_notification' });
    return;
  }
  const recipient = await loadRecipient(ctx, row.userId);
  if (recipient.skip !== null) {
    ctx.log.info('email.skipped', { template, reason: recipient.skip });
    return;
  }
  const contacts = brandContacts();
  const rendered = renderEmail(
    'admin_alert',
    {
      locale: recipient.locale,
      contacts,
      kind: target.data.alert,
      link: `${ctx.env.ADMIN_URL}${adminAlertPath(target.data.subject_type, target.data.id)}`,
    },
    translatorFor(recipient.locale),
  );
  await deliver(ctx, template, rendered, recipient.to, contacts);
}

/**
 * J-notify.email: sends one user email by template. Skips, logging `email.skipped` with a reason,
 * when the recipient, the address or an active account is missing, the address bounced, the user
 * turned the email off, the postal address an email a user can turn off needs is not known, or
 * the daily cap is reached. A provider refusal is logged as `email.failed` and completes; an
 * outage throws so the job retries. Never logs the address, the subject, the body or the token.
 */
export const notifyEmail: JobDefinition<'notify.email'> = {
  name: 'notify.email',
  queue: QUEUE_OPTIONS['notify.email'].queue,
  work: QUEUE_OPTIONS['notify.email'].work,
  async handle(payload, ctx) {
    switch (payload.template) {
      case 'signin_method_added':
        return sendSigninMethodAdded(payload, ctx);
      case 'deadline_reminder':
      case 'deadline_changed':
        return sendDeadlineEmail(payload, ctx);
      case 'admin_alert':
        return sendAdminAlert(payload, ctx);
      case 'removal_outcome':
        // No template renders it yet: the job completes and sends nothing (D-957).
        ctx.log.info('email.skipped', { template: payload.template, reason: 'template_not_built' });
        return;
      default:
        return assertNever(payload);
    }
  },
};
