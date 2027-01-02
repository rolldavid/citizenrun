import {
  AdminAlertTargetSchema,
  authIdentities,
  emailCodes,
  notifications,
  passkeys,
  reminderClosed,
  takesAccountMail,
  users,
} from '@citizenrun/db';
import {
  BRAND,
  LIMITS,
  assertNever,
  createI18n,
  daysUntil,
  resolveNotificationSetting,
  usesGenericAlert,
} from '@citizenrun/shared';
import type { EmailMessage, JobPayload } from '@citizenrun/shared';
import {
  NOT_ME_PATH,
  challengeEmailCode,
  emailCodeHash,
  signNotMe,
  wayRef,
} from '@citizenrun/shared/crypto';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { JobContext } from '../../context.ts';
import { adminAlertPath } from '../../lib/email/admin-alert.ts';
import { renderEmail, toEmailMessage } from '../../lib/email/render.ts';
import type { EmailContacts, NotificationsT, RenderedUserEmail } from '../../lib/email/render.ts';
import { unsubscribeUrl } from '../../lib/email/unsubscribe.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError, errorClassOf } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { countUserEmail, countUserEmailBelow, uncountUserEmail } from './email-cap.ts';
import {
  loadAccountNoticeEmailFacts,
  loadDeadlineEmailFacts,
  loadRemovalOutcomeFacts,
} from './email-data.ts';
import type { AccountNoticeEmailFacts, DeadlineEmailFacts } from './email-data.ts';

type EmailPayload = JobPayload<'notify.email'>;
type SigninMethodAdded = Extract<EmailPayload, { template: 'signin_method_added' }>;
type SigninMethodRemoved = Extract<EmailPayload, { template: 'signin_method_removed' }>;
type SigninCode = Extract<EmailPayload, { template: 'signin_code' }>;
type ChatsNotice = Extract<
  EmailPayload,
  { template: 'chats_fresh_start' | 'chats_copy_aside' | 'chats_returned' }
>;
type DeadlineEmail = Extract<
  EmailPayload,
  { template: 'deadline_reminder' | 'deadline_changed' | 'government_ends' }
>;
type AdminAlertEmail = Extract<EmailPayload, { template: 'admin_alert' }>;
type AccountNoticeEmail = Extract<EmailPayload, { template: 'account_notice' }>;
type RemovalOutcomeEmail = Extract<EmailPayload, { template: 'removal_outcome' }>;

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
  | 'deadline_unknown'
  | 'end_day_unknown'
  | 'declaration_ended'
  | 'cap'
  | 'no_support_email'
  | 'no_request'
  | 'not_decided'
  | 'already_sent'
  | 'contact_not_email'
  | 'no_challenge';

/** One `email_refused` alert a day (J-ops.alert's throttle). */
const EMAIL_REFUSED_THROTTLE_SECONDS = 86_400;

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

// Skips, in order: no row, no address, an address no such email goes to, an account not active. A
// complaint stops no email about a way in (D-1257).
async function loadRecipient(
  ctx: JobContext,
  userId: string,
  isAboutWayIn: boolean,
): Promise<Recipient> {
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
  if (!(isAboutWayIn ? takesAccountMail(user.emailStatus) : user.emailStatus === 'ok')) {
    return { skip: 'email_status' };
  }
  if (user.status !== 'active') {
    return { skip: 'not_active' };
  }
  return { skip: null, userId, to: user.email, locale: user.locale };
}

// Sends one rendered email; true once the provider took it. A refusal is logged as `email.failed`
// and completes the job; an outage throws so the job retries. Never logs the address, the subject,
// the body, a token or a URL.
async function deliver(
  ctx: JobContext,
  template: EmailPayload['template'],
  rendered: RenderedUserEmail,
  to: string,
  contacts: EmailContacts,
): Promise<boolean> {
  return handOver(ctx, template, toEmailMessage(rendered, { to, jobId: ctx.job.id, contacts }));
}

async function handOver(
  ctx: JobContext,
  template: EmailPayload['template'],
  message: EmailMessage,
): Promise<boolean> {
  try {
    await ctx.mailer.sendEmail(message);
  } catch (error) {
    if (error instanceof PermanentJobError) {
      ctx.log.error('email.failed', { template, errorClass: errorClassOf(error) });
      return false;
    }
    throw error;
  }
  ctx.log.info('email.sent', { template });
  return true;
}

// `deliver` for an email counted in the user's daily cap at `now`: an email the provider did not take
// is not counted, since the job counts it again when it retries.
async function deliverCounted(
  ctx: JobContext,
  template: EmailPayload['template'],
  rendered: RenderedUserEmail,
  recipient: { userId: string; to: string },
  contacts: EmailContacts,
  now: Date,
): Promise<boolean> {
  try {
    return await deliver(ctx, template, rendered, recipient.to, contacts);
  } catch (error) {
    await uncountUserEmail(ctx.db, recipient.userId, now);
    throw error;
  }
}

// Takes the address off the provider's list before an email that must reach it (D-1257): a complaint, or a
// bounce of long ago, would have it thrown away in silence. Where our key may not do that, the email goes
// all the same. False where the provider refused, which is a fault of ours.
async function unblock(
  ctx: JobContext,
  template: EmailPayload['template'],
  address: string,
): Promise<boolean> {
  try {
    await ctx.mailer.unblock(address);
    return true;
  } catch (error) {
    if (error instanceof PermanentJobError) {
      ctx.log.error('email.failed', { template, errorClass: errorClassOf(error) });
      return false;
    }
    throw error;
  }
}

// A refusal that is no bounce is a fault of ours, as a wrong key is (D-1257).
async function raiseRefused(ctx: JobContext): Promise<void> {
  await ctx.enqueue(
    'ops.alert',
    { kind: 'email_refused', values: {} },
    { throttle: { seconds: EMAIL_REFUSED_THROTTLE_SECONDS, key: 'email_refused' } },
  );
}

/**
 * The code of a sign-in to an address that is taken off the provider's list first. The challenge says to
 * whom, and the code is made again from it, so neither stands in the job (D-1257).
 */
async function sendSigninCode(payload: SigninCode, ctx: JobContext): Promise<void> {
  const { template, challengeId } = payload;
  // index: email_codes_pkey
  const [challenge] = await ctx.db
    .select({
      email: emailCodes.email,
      codeHash: emailCodes.codeHash,
      sendCount: emailCodes.sendCount,
      expiresAt: emailCodes.expiresAt,
      locale: users.locale,
    })
    .from(emailCodes)
    .innerJoin(users, eq(users.email, emailCodes.email))
    .where(eq(emailCodes.id, challengeId));
  const sendCount = challenge?.sendCount ?? 0;
  const code = challengeEmailCode(ctx.keys, { id: challengeId, sendCount });
  if (
    challenge === undefined ||
    challenge.expiresAt.getTime() <= ctx.now().getTime() ||
    emailCodeHash(ctx.keys, challenge.email, code) !== challenge.codeHash
  ) {
    ctx.log.info('email.skipped', { template, reason: 'no_challenge' satisfies SkipReason });
    return;
  }
  const { email: to, locale } = challenge;
  const contacts = brandContacts();
  const { subject, text, html } = renderEmail(
    template,
    { code, locale, contacts },
    translatorFor(locale),
  );
  const idempotencyKey = `signin-${challengeId}-${String(sendCount)}`;
  const isSent =
    (await unblock(ctx, template, to)) &&
    (await handOver(ctx, template, { to, subject, text, html, idempotencyKey }));
  if (!isSent) {
    await raiseRefused(ctx);
  }
}

type ToldWay = { way: string; addedAt: Date };

// The way in the notice is about, and when the account got it; null where it has it no more.
async function toldWayOf(ctx: JobContext, payload: SigninMethodAdded): Promise<ToldWay | null> {
  const { userId, provider, passkeyRef } = payload;
  if (provider !== 'passkey') {
    // index: auth_identities_user
    const [row] = await ctx.db
      .select({ addedAt: authIdentities.createdAt })
      .from(authIdentities)
      .where(and(eq(authIdentities.userId, userId), eq(authIdentities.provider, provider)))
      .orderBy(desc(authIdentities.createdAt))
      .limit(1);
    return row === undefined ? null : { way: provider, addedAt: row.addedAt };
  }
  // index: passkeys_user
  const own = await ctx.db
    .select({ way: passkeys.credentialId, addedAt: passkeys.createdAt })
    .from(passkeys)
    .where(eq(passkeys.userId, userId));
  return own.find(({ way }) => wayRef(way) === passkeyRef) ?? null;
}

// The link "This wasn't me", of a way that is not the address itself (D-1251). It is made from the time of
// the job, so that a second try sends the same email. The secret is in no job and no log. An address that was
// new itself when the way was asked for gets none (D-1257).
async function notMeUrlOf(
  ctx: JobContext,
  payload: SigninMethodAdded,
  address: string,
): Promise<string | null> {
  const { userId, provider, withoutLink = false } = payload;
  if (provider === 'email' || withoutLink) {
    return null;
  }
  const { createdOn } = ctx.job;
  const told = await toldWayOf(ctx, payload);
  const { way, addedAt } = told ?? { way: provider, addedAt: createdOn };
  const secret = signNotMe(ctx.keys, { userId, way, address, addedAt }, createdOn);
  return `${ctx.env.PUBLIC_URL}${NOT_ME_PATH}#${secret}`;
}

// The seven days of the way begin: its email was taken, or none can reach the account (D-1251).
async function startDays(ctx: JobContext, payload: SigninMethodAdded, now: Date): Promise<void> {
  const { userId, provider } = payload;
  if (provider !== 'passkey') {
    // index: auth_identities_user
    await ctx.db
      .update(authIdentities)
      .set({ agesFrom: now })
      .where(
        and(
          eq(authIdentities.userId, userId),
          eq(authIdentities.provider, provider),
          isNull(authIdentities.agesFrom),
        ),
      );
    return;
  }
  const told = await toldWayOf(ctx, payload);
  if (told !== null) {
    // index: passkeys_pkey
    await ctx.db
      .update(passkeys)
      .set({ agesFrom: now })
      .where(and(eq(passkeys.credentialId, told.way), isNull(passkeys.agesFrom)));
  }
}

/**
 * A security notice of the account: counted in the daily cap, never skipped by it (D-246). The job was
 * created in the transaction of what it tells of, so its creation is the time of that.
 */
async function sendSecurityNotice(
  payload: SigninMethodAdded | SigninMethodRemoved | ChatsNotice,
  ctx: JobContext,
): Promise<void> {
  const { template } = payload;
  const isAboutWayIn = payload.template !== 'chats_fresh_start';
  const recipient = await loadRecipient(ctx, payload.userId, isAboutWayIn);
  if (recipient.skip !== null) {
    ctx.log.info('email.skipped', { template, reason: recipient.skip });
    const isUnreachable = recipient.skip === 'no_address' || recipient.skip === 'email_status';
    if (payload.template === 'signin_method_added' && isUnreachable) {
      await startDays(ctx, payload, ctx.now());
    }
    return;
  }

  if (isAboutWayIn && !(await unblock(ctx, template, recipient.to))) {
    await raiseRefused(ctx);
    return;
  }

  const now = ctx.now();
  await countUserEmail(ctx.db, recipient.userId, now);

  const contacts = brandContacts();
  const { locale } = recipient;
  const at = ctx.job.createdOn.toISOString();
  const t = translatorFor(locale);
  const date = at.slice(0, 10);
  let rendered: RenderedUserEmail;
  switch (payload.template) {
    case 'signin_method_added':
      rendered = renderEmail(
        'signin_method_added',
        {
          provider: payload.provider,
          notMeUrl: await notMeUrlOf(ctx, payload, recipient.to),
          date,
          locale,
          contacts,
        },
        t,
      );
      break;
    case 'signin_method_removed':
      rendered = renderEmail(
        'signin_method_removed',
        { provider: payload.provider, date, locale, contacts },
        t,
      );
      break;
    case 'chats_fresh_start':
    case 'chats_copy_aside':
    case 'chats_returned':
      rendered = renderEmail(
        payload.template,
        { at, locale, contacts, publicUrl: ctx.env.PUBLIC_URL },
        t,
      );
      break;
  }
  const isTaken = await deliverCounted(ctx, template, rendered, recipient, contacts, now);
  if (!isTaken) {
    // The days wait: the hourly rule sends another one (H16).
    await raiseRefused(ctx);
  } else if (payload.template === 'signin_method_added') {
    await startDays(ctx, payload, now);
  }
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
  if (template === 'government_ends') {
    if (facts.declaration?.isOpen !== true) {
      return { skip: 'declaration_ended' };
    }
    return facts.governmentEnd === null
      ? { skip: 'end_day_unknown' }
      : { skip: null, to: user.email, days: 0 };
  }
  // Email is for declared offices only.
  if (facts.declaration?.isOpen !== true) {
    return { skip: 'not_declared' };
  }
  // No current row states the deadline any more.
  if (facts.reminder === null) {
    return { skip: 'deadline_unknown' };
  }
  if (reminderClosed(facts.reminder, facts.office.timezone, now)) {
    return { skip: 'deadline_passed' };
  }
  const days = daysUntil(facts.reminder.closesOn, facts.office.timezone, now);
  return { skip: null, to: user.email, days };
}

// The email of the template, generic for a private declaration whose alerts do not name the
// office.
function renderDeadlineEmail(
  payload: DeadlineEmail,
  facts: DeadlineEmailFacts,
  base: { locale: string; contacts: EmailContacts; publicUrl: string; unsubscribeUrl: string },
  days: number,
): RenderedUserEmail {
  const { declaration, office, reminder, governmentEnd } = facts;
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
  if (payload.template === 'government_ends') {
    return renderEmail(
      'government_ends',
      {
        ...base,
        named:
          generic || governmentEnd === null
            ? null
            : { office: office.title, slug: office.slug, ...governmentEnd },
      },
      t,
    );
  }
  return renderEmail(
    'deadline_reminder',
    {
      ...base,
      days,
      unsettled: reminder?.unsettled === true,
      named:
        generic || reminder === null
          ? null
          : {
              office: office.title,
              slug: office.slug,
              closesOn: reminder.closesOn,
              closesTime: reminder.closesTime,
              timezone: office.timezone,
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

  const facts = await loadDeadlineEmailFacts(ctx.db, payload.notificationId, template, now);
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

  // At most 5 reminder and notice emails a UTC day to one user (D-246): one over that is neither sent
  // nor counted.
  if (!(await countUserEmailBelow(ctx.db, facts.userId, now, LIMITS.reminderEmailsPerDay))) {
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
      // The end of a government is turned off with the changed deadlines: it has no switch of its own.
      unsubscribeUrl: unsubscribeUrl(
        ctx.keys,
        ctx.env.PUBLIC_URL,
        facts.userId,
        template === 'government_ends' ? 'deadline_changed' : template,
        now,
      ),
    },
    check.days,
  );
  await deliverCounted(
    ctx,
    template,
    rendered,
    { userId: facts.userId, to: check.to },
    contacts,
    now,
  );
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
  const recipient = await loadRecipient(ctx, row.userId, false);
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

/** The checks before an account notice email is counted: a skip reason, or the address. */
type NoticeCheck =
  { skip: SkipReason } | { skip: null; to: string; notice: 'suspended' | 'restored' };

// J-notify.email step 2 for an account notice, in its order: no address, a bounced address, an
// account not active (a suspension goes to its suspended user), the email setting off, the postal
// address not known, and a suspension while the support address is not known.
function checkAccountNotice(facts: AccountNoticeEmailFacts, contacts: EmailContacts): NoticeCheck {
  const { user, notice } = facts;
  // Only suspensions and restorations are emailed.
  if (notice !== 'suspended' && notice !== 'restored') {
    return { skip: 'no_notification' };
  }
  if (user.email === null) {
    return { skip: 'no_address' };
  }
  if (user.emailStatus !== 'ok') {
    return { skip: 'email_status' };
  }
  if (notice !== 'suspended' && user.status !== 'active') {
    return { skip: 'not_active' };
  }
  if (!resolveNotificationSetting(user.notificationSettings, 'account_notice', 'email')) {
    return { skip: 'opted_out' };
  }
  if (contacts.postalAddress === null) {
    return { skip: 'no_postal_address' };
  }
  if (notice === 'suspended' && contacts.supportEmail === null) {
    return { skip: 'no_support_email' };
  }
  return { skip: null, to: user.email, notice };
}

// A suspension or a restoration: an email the user can turn off, counted in the daily cap.
async function sendAccountNotice(payload: AccountNoticeEmail, ctx: JobContext): Promise<void> {
  const { template } = payload;
  const now = ctx.now();
  const skip = (reason: SkipReason): void => {
    ctx.log.info('email.skipped', { template, reason });
  };
  const facts = await loadAccountNoticeEmailFacts(ctx.db, payload.notificationId);
  if (facts === null) {
    skip('no_notification');
    return;
  }
  const contacts = brandContacts();
  const check = checkAccountNotice(facts, contacts);
  if (check.skip !== null) {
    skip(check.skip);
    return;
  }
  if (!(await countUserEmailBelow(ctx.db, facts.userId, now, LIMITS.reminderEmailsPerDay))) {
    skip('cap');
    return;
  }
  const rendered = renderEmail(
    'account_notice',
    {
      locale: facts.user.locale,
      contacts,
      publicUrl: ctx.env.PUBLIC_URL,
      unsubscribeUrl: unsubscribeUrl(ctx.keys, ctx.env.PUBLIC_URL, facts.userId, template, now),
      notice: check.notice,
      suspendedReason: facts.user.suspendedReason,
    },
    translatorFor(facts.user.locale),
  );
  await deliverCounted(
    ctx,
    template,
    rendered,
    { userId: facts.userId, to: check.to },
    contacts,
    now,
  );
}

// An email address as zod reads one; a contact that is not one is answered by other means.
const EmailAddressSchema = z.email();

// The decision on a removal request, to its requester (who has no account): in English, not
// counted, never opted out of; sent once, marked by `outcome_sent_at`. Never logs the contact or
// the request's number.
async function sendRemovalOutcome(payload: RemovalOutcomeEmail, ctx: JobContext): Promise<void> {
  const { template } = payload;
  const skip = (reason: SkipReason): void => {
    ctx.log.info('email.skipped', { template, reason });
  };
  const request = await loadRemovalOutcomeFacts(ctx.db, payload.requestId);
  if (request === null) {
    skip('no_request');
    return;
  }
  if (request.status !== 'upheld' && request.status !== 'rejected') {
    skip('not_decided');
    return;
  }
  if (request.outcomeSentAt !== null) {
    skip('already_sent');
    return;
  }
  const to = EmailAddressSchema.safeParse(request.requesterContact);
  if (!to.success) {
    skip('contact_not_email');
    return;
  }
  const contacts = brandContacts();
  const rendered = renderEmail(
    'removal_outcome',
    { locale: 'en', contacts, number: request.number, outcome: request.status },
    translatorFor('en'),
  );
  if (await deliver(ctx, template, rendered, to.data, contacts)) {
    // index: removal_requests_pkey
    await ctx.db.execute(
      sql`update removal_requests set outcome_sent_at = ${ctx.now().toISOString()}::timestamptz
          where id = ${payload.requestId}::uuid and outcome_sent_at is null`,
    );
  }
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
      case 'signin_code':
        return sendSigninCode(payload, ctx);
      case 'signin_method_added':
      case 'signin_method_removed':
      case 'chats_fresh_start':
      case 'chats_copy_aside':
      case 'chats_returned':
        return sendSecurityNotice(payload, ctx);
      case 'deadline_reminder':
      case 'deadline_changed':
      case 'government_ends':
        return sendDeadlineEmail(payload, ctx);
      case 'admin_alert':
        return sendAdminAlert(payload, ctx);
      case 'account_notice':
        return sendAccountNotice(payload, ctx);
      case 'removal_outcome':
        return sendRemovalOutcome(payload, ctx);
      default:
        return assertNever(payload);
    }
  },
};
