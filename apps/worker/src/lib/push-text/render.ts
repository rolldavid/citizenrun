import { assertNever, daysUntil, notificationDeepLink } from '@citizenrun/shared';
import type { SuspendedReason } from '@citizenrun/shared';
import type { NotificationsT } from '../email/render.ts';
import type { PushMessage } from '../push.ts';
import { PUSH_DELIVERY } from './delivery.ts';

/** What the app reads from a push (INV-46): the path it opens, the notification id and the type. */
export type PushData = { url: string; nid: string | null; t: string };

/** The facts of an office a push may name, read from current rows when sending. */
export type PushOfficeFacts = { id: string; slug: string; title: string; timezone: string | null };

/** The account notices pushed so far; the two links notices are not pushed yet. */
export type PushedNotice =
  'export_ready' | 'suspended' | 'restored' | 'content_removed' | 'post_failed' | 'profile_reset';

/** The subject an account notice names (03c section 4.4). */
export type NoticeSubjectType = 'user' | 'post' | 'comment' | 'declaration' | 'export' | 'person';

/**
 * One notification row as J-notify.push hands it to the renderer. `generic` is true when the
 * recipient's open declaration on the office is private with `name_in_alerts` off;
 * `declared` is true when the recipient has an open declaration on the office. A social row
 * carries its actor's current handle and its `group_key`; an admin alert has no member, because it
 * is never pushed (D-801).
 */
export type PushRow =
  | {
      type: 'like' | 'comment' | 'reply' | 'tag';
      id: string;
      actorId: string;
      actorHandle: string;
      postId: string;
      groupKey: string;
    }
  | { type: 'follow'; id: string; actorId: string; actorHandle: string; groupKey: string }
  | { type: 'report_outcome'; id: string; reportId: string; outcome: 'actioned' | 'dismissed' }
  | {
      type: 'public_declaration';
      id: string;
      actorId: string;
      actorHandle: string;
      office: PushOfficeFacts;
      generic: boolean;
    }
  | {
      type: 'deadline_reminder';
      id: string;
      electionId: string;
      closesOn: string;
      office: PushOfficeFacts;
      declared: boolean;
      generic: boolean;
    }
  | { type: 'deadline_changed'; id: string; office: PushOfficeFacts; generic: boolean }
  | {
      type: 'new_filing';
      id: string;
      office: PushOfficeFacts;
      /** The filed person's current slug. */
      personSlug: string;
      generic: boolean;
    }
  | {
      type: 'claim_prompt';
      id: string;
      candidacyId: string;
      office: PushOfficeFacts;
      personSlug: string;
      generic: boolean;
    }
  | {
      type: 'account_notice';
      id: string;
      notice: PushedNotice;
      subjectType: NoticeSubjectType;
      /** `users.suspended_reason` read at send time, for a suspension; null otherwise. */
      suspendedReason: SuspendedReason | null;
    };

/** A push ready to send, but for the token it goes to. */
export type RenderedPush = Omit<PushMessage, 'to'>;

/**
 * What rendering reads besides the rows: the text, the clock and the brand's support address,
 * which a suspension's sentence names (null while it is not known; such a row is never rendered).
 */
type RenderContext = { t: NotificationsT; now: Date; supportEmail?: string | null };

type SocialRow = Extract<PushRow, { type: 'like' | 'comment' | 'reply' | 'tag' | 'follow' }>;
type ReportOutcomeRow = Extract<PushRow, { type: 'report_outcome' }>;

type PublicDeclarationRow = Extract<PushRow, { type: 'public_declaration' }>;
type DeadlineReminderRow = Extract<PushRow, { type: 'deadline_reminder' }>;
type DeadlineChangedRow = Extract<PushRow, { type: 'deadline_changed' }>;
type AccountNoticeRow = Extract<PushRow, { type: 'account_notice' }>;
type NewFilingRow = Extract<PushRow, { type: 'new_filing' }>;
type ClaimPromptRow = Extract<PushRow, { type: 'claim_prompt' }>;

// Push text is plain text: i18next escapes nothing. Spread into each call's options, so the
// catalog check reads only the interpolated values.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

// The path of a push about several offices: it names none, since one may be a private declaration.
const MANY_OFFICES_PATH = '/activity';

// The text and link of a push, before the delivery values of its type.
type PushText = { title: string | null; body: string; url: string };

function sameType<T extends PushRow['type']>(
  rows: readonly PushRow[],
  type: T,
): readonly Extract<PushRow, { type: T }>[] {
  const matching = rows.filter((row): row is Extract<PushRow, { type: T }> => row.type === type);
  if (matching.length !== rows.length) {
    throw new RangeError('A push carries rows of one type.');
  }
  return matching;
}

function onlyRow<T>(rows: readonly T[]): T {
  const [row] = rows;
  if (row === undefined || rows.length !== 1) {
    throw new RangeError('This notification type is never batched.');
  }
  return row;
}

// One row, or rows of one office from one actor.
function singleDeclarationText(
  row: PublicDeclarationRow,
  generic: boolean,
  t: NotificationsT,
): PushText {
  const url = notificationDeepLink({
    type: 'public_declaration',
    officeSlug: row.office.slug,
    generic,
  });
  if (generic) {
    return { title: null, body: t('notifications:publicDeclaration.generic', PLAIN_TEXT), url };
  }
  return {
    title: null,
    body: t('notifications:publicDeclaration.single', {
      actor: `@${row.actorHandle}`,
      office: row.office.title,
      ...PLAIN_TEXT,
    }),
    url,
  };
}

// The push group of a public declaration is its office; `others` counts the distinct
// actors besides the newest row's.
function publicDeclarationText(rows: readonly PublicDeclarationRow[], t: NotificationsT): PushText {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  const others = new Set(rows.map((row) => row.actorId)).size - 1;
  const offices = new Set(rows.map((row) => row.office.id)).size;
  const actor = `@${newest.actorHandle}`;
  if (offices > 1) {
    if (others === 0) {
      return singleDeclarationText(newest, newest.generic, t);
    }
    return {
      title: null,
      body: t('notifications:publicDeclaration.pushMany', { actor, count: others, ...PLAIN_TEXT }),
      url: MANY_OFFICES_PATH,
    };
  }
  // Every row of one office has the same recipient's declaration behind it; any generic row keeps
  // the push generic.
  const generic = rows.some((row) => row.generic);
  if (others === 0 || generic) {
    return singleDeclarationText(newest, generic, t);
  }
  return {
    title: null,
    body: t('notifications:publicDeclaration.grouped', {
      actor,
      office: newest.office.title,
      count: others,
      ...PLAIN_TEXT,
    }),
    url: notificationDeepLink({
      type: 'public_declaration',
      officeSlug: newest.office.slug,
      generic: false,
    }),
  };
}

function deadlineReminderBody(row: DeadlineReminderRow, count: number, t: NotificationsT): string {
  if (row.generic) {
    return count === 0
      ? t('notifications:deadlineReminder.genericToday', PLAIN_TEXT)
      : t('notifications:deadlineReminder.generic', { count, ...PLAIN_TEXT });
  }
  const office = row.office.title;
  return count === 0
    ? t('notifications:deadlineReminder.bodyToday', { office, ...PLAIN_TEXT })
    : t('notifications:deadlineReminder.body', { office, count, ...PLAIN_TEXT });
}

function deadlineReminderText(row: DeadlineReminderRow, ctx: RenderContext): PushText {
  // The days left at send time, in the office's zone (L-days-until).
  const count = daysUntil(row.closesOn, row.office.timezone, ctx.now);
  if (count < 0) {
    throw new RangeError('The deadline has passed.');
  }
  return {
    title: ctx.t('notifications:deadlineReminder.title', PLAIN_TEXT),
    body: deadlineReminderBody(row, count, ctx.t),
    url: notificationDeepLink({
      type: 'deadline_reminder',
      officeSlug: row.office.slug,
      declared: row.declared,
      generic: row.generic,
    }),
  };
}

function deadlineChangedText(row: DeadlineChangedRow, t: NotificationsT): PushText {
  return {
    title: t('notifications:deadlineChanged.title', PLAIN_TEXT),
    body: row.generic
      ? t('notifications:deadlineChanged.generic', PLAIN_TEXT)
      : t('notifications:deadlineChanged.body', { office: row.office.title, ...PLAIN_TEXT }),
    url: notificationDeepLink({
      type: 'deadline_changed',
      officeSlug: row.office.slug,
      generic: row.generic,
    }),
  };
}

// A push group of new filings is the rows of one office (PC04-53); `count` is the rows. Any row
// about a private declaration's office keeps the push generic and the link on the profile (R-113).
function newFilingText(rows: readonly NewFilingRow[], t: NotificationsT): PushText {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  const generic = rows.some((row) => row.generic);
  const url = notificationDeepLink({
    type: 'new_filing',
    personSlug: newest.personSlug,
    generic,
  });
  if (generic) {
    return { title: null, body: t('notifications:newFiling.generic', PLAIN_TEXT), url };
  }
  const count = rows.length;
  if (count === 1) {
    return {
      title: null,
      body: t('notifications:newFiling.single', { office: newest.office.title, ...PLAIN_TEXT }),
      url,
    };
  }
  const offices = new Set(rows.map((row) => row.office.id)).size;
  const body =
    offices > 1
      ? t('notifications:newFiling.pushMany', { count, ...PLAIN_TEXT })
      : t('notifications:newFiling.grouped', { office: newest.office.title, count, ...PLAIN_TEXT });
  return { title: null, body, url };
}

function claimPromptText(row: ClaimPromptRow, t: NotificationsT): PushText {
  return {
    title: null,
    body: row.generic
      ? t('notifications:claimPrompt.generic', PLAIN_TEXT)
      : t('notifications:claimPrompt.body', { office: row.office.title, ...PLAIN_TEXT }),
    url: notificationDeepLink({
      type: 'claim_prompt',
      personSlug: row.personSlug,
      generic: row.generic,
    }),
  };
}

// The type's one-row sentence: an explicit key per type, so the catalog check sees every key read.
function socialSingle(type: SocialRow['type'], actor: string, t: NotificationsT): string {
  switch (type) {
    case 'like':
      return t('notifications:like.single', { actor, ...PLAIN_TEXT });
    case 'comment':
      return t('notifications:comment.single', { actor, ...PLAIN_TEXT });
    case 'reply':
      return t('notifications:reply.single', { actor, ...PLAIN_TEXT });
    case 'follow':
      return t('notifications:follow.single', { actor, ...PLAIN_TEXT });
    case 'tag':
      return t('notifications:tag.single', { actor, ...PLAIN_TEXT });
    default:
      return assertNever(type);
  }
}

// Several rows of one push group; `count` the distinct actors besides the newest row's.
function socialGrouped(
  type: SocialRow['type'],
  actor: string,
  count: number,
  t: NotificationsT,
): string {
  const values = { actor, count, ...PLAIN_TEXT };
  switch (type) {
    case 'like':
      return t('notifications:like.grouped', values);
    case 'comment':
      return t('notifications:comment.grouped', values);
    case 'reply':
      return t('notifications:reply.grouped', values);
    case 'follow':
      return t('notifications:follow.grouped', values);
    case 'tag':
      return t('notifications:tag.grouped', values);
    default:
      return assertNever(type);
  }
}

// Rows of several push groups. `follow` and `tag` have one group a day, so they have no such key
// and stay grouped.
function socialMany(
  type: SocialRow['type'],
  actor: string,
  count: number,
  t: NotificationsT,
): string {
  const values = { actor, count, ...PLAIN_TEXT };
  switch (type) {
    case 'like':
      return t('notifications:like.pushMany', values);
    case 'comment':
      return t('notifications:comment.pushMany', values);
    case 'reply':
      return t('notifications:reply.pushMany', values);
    case 'follow':
    case 'tag':
      return socialGrouped(type, actor, count, t);
    default:
      return assertNever(type);
  }
}

function socialUrl(row: SocialRow): string {
  return row.type === 'follow'
    ? notificationDeepLink({ type: 'follow', actorHandle: row.actorHandle })
    : notificationDeepLink({ type: row.type, postId: row.postId });
}

// One row → the single key; rows of one group_key → grouped; rows of several → pushMany (4.5).
// The link is the newest row's: its post, or the newest follower's profile.
function socialText(rows: readonly SocialRow[], t: NotificationsT): PushText {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  const actor = `@${newest.actorHandle}`;
  const others = new Set(rows.map((row) => row.actorId)).size - 1;
  const groups = new Set(rows.map((row) => row.groupKey)).size;
  const url = socialUrl(newest);
  if (others === 0) {
    return { title: null, body: socialSingle(newest.type, actor, t), url };
  }
  const body =
    groups > 1
      ? socialMany(newest.type, actor, others, t)
      : socialGrouped(newest.type, actor, others, t);
  return { title: null, body, url };
}

function reportOutcomeText(row: ReportOutcomeRow, t: NotificationsT): PushText {
  return {
    title: null,
    body:
      row.outcome === 'actioned'
        ? t('notifications:reportOutcome.actioned', PLAIN_TEXT)
        : t('notifications:reportOutcome.dismissed', PLAIN_TEXT),
    url: notificationDeepLink({ type: 'report_outcome' }),
  };
}

// A suspension's sentence by its reason, with the address to appeal to; null reads as `other`.
function suspendedText(
  reason: SuspendedReason | null,
  supportEmail: string,
  t: NotificationsT,
): string {
  const values = { supportEmail, ...PLAIN_TEXT };
  const named = reason ?? 'other';
  switch (named) {
    case 'content_policy':
      return t('notifications:accountNotice.suspendedContentPolicy', values);
    case 'spam':
      return t('notifications:accountNotice.suspendedSpam', values);
    case 'impersonation':
      return t('notifications:accountNotice.suspendedImpersonation', values);
    case 'copyright':
      return t('notifications:accountNotice.suspendedCopyright', values);
    case 'under_18':
      return t('notifications:accountNotice.suspendedUnder18', values);
    case 'legal':
      return t('notifications:accountNotice.suspendedLegal', values);
    case 'other':
      return t('notifications:accountNotice.suspendedOther', values);
    default:
      return assertNever(named);
  }
}

function removedText(subjectType: NoticeSubjectType, t: NotificationsT): string {
  switch (subjectType) {
    case 'post':
      return t('notifications:accountNotice.removedPost', PLAIN_TEXT);
    case 'comment':
      return t('notifications:accountNotice.removedComment', PLAIN_TEXT);
    case 'declaration':
      return t('notifications:accountNotice.removedDeclaration', PLAIN_TEXT);
    case 'user':
    case 'export':
    case 'person':
      throw new RangeError('A removal names a post, a comment or a declaration.');
    default:
      return assertNever(subjectType);
  }
}

function accountNoticeBody(row: AccountNoticeRow, ctx: RenderContext): string {
  const { t } = ctx;
  switch (row.notice) {
    case 'export_ready':
      return t('notifications:accountNotice.exportReady', PLAIN_TEXT);
    case 'suspended': {
      const supportEmail = ctx.supportEmail ?? null;
      if (supportEmail === null) {
        throw new RangeError('A suspension names the support address.');
      }
      return suspendedText(row.suspendedReason, supportEmail, t);
    }
    case 'restored':
      return t('notifications:accountNotice.restored', PLAIN_TEXT);
    case 'content_removed':
      return removedText(row.subjectType, t);
    case 'post_failed':
      return t('notifications:accountNotice.postFailed', PLAIN_TEXT);
    case 'profile_reset':
      return t('notifications:accountNotice.profileReset', PLAIN_TEXT);
    default:
      return assertNever(row.notice);
  }
}

function accountNoticeText(row: AccountNoticeRow, ctx: RenderContext): PushText {
  return {
    title: null,
    body: accountNoticeBody(row, ctx),
    url: notificationDeepLink({ type: 'account_notice', notice: row.notice, personSlug: null }),
  };
}

function finish(
  text: PushText,
  type: PushRow['type'],
  newestId: string,
  collapseId: string,
): RenderedPush {
  const delivery = PUSH_DELIVERY[type];
  return {
    title: text.title,
    body: text.body,
    // Ids and the route only (INV-46); never a title, a slug outside the path or a ballot line.
    data: { url: text.url, nid: newestId, t: type },
    ttl: delivery.ttl,
    priority: delivery.priority,
    collapseId,
    channelId: delivery.channelId,
    sound: 'default',
  };
}

/**
 * The push for the rows one J-notify.push job carries, newest first. Throws RangeError for an
 * empty list, for rows of two types, for two rows of a type that is never batched, for a
 * reminder whose day count is negative, or for a suspension while the support address is null.
 */
export function renderPush(rows: readonly PushRow[], ctx: RenderContext): RenderedPush {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  switch (newest.type) {
    case 'like':
    case 'comment':
    case 'reply':
    case 'follow':
    case 'tag':
      return finish(
        socialText(sameType(rows, newest.type), ctx.t),
        newest.type,
        newest.id,
        `n:${newest.type}`,
      );
    case 'report_outcome': {
      const row = onlyRow(sameType(rows, 'report_outcome'));
      return finish(reportOutcomeText(row, ctx.t), row.type, row.id, `n:report:${row.reportId}`);
    }
    case 'public_declaration':
      return finish(
        publicDeclarationText(sameType(rows, 'public_declaration'), ctx.t),
        newest.type,
        newest.id,
        'n:public_declaration',
      );
    case 'new_filing':
      return finish(
        newFilingText(sameType(rows, 'new_filing'), ctx.t),
        newest.type,
        newest.id,
        'n:new_filing',
      );
    case 'claim_prompt': {
      const row = onlyRow(sameType(rows, 'claim_prompt'));
      return finish(
        claimPromptText(row, ctx.t),
        row.type,
        row.id,
        `n:claim_prompt:${row.candidacyId}`,
      );
    }
    case 'deadline_reminder': {
      const row = onlyRow(sameType(rows, 'deadline_reminder'));
      return finish(
        deadlineReminderText(row, ctx),
        row.type,
        row.id,
        `n:deadline:${row.electionId}`,
      );
    }
    case 'deadline_changed': {
      const row = onlyRow(sameType(rows, 'deadline_changed'));
      return finish(
        deadlineChangedText(row, ctx.t),
        row.type,
        row.id,
        `n:deadline_changed:${row.office.id}`,
      );
    }
    case 'account_notice': {
      const row = onlyRow(sameType(rows, 'account_notice'));
      return finish(accountNoticeText(row, ctx), row.type, row.id, `n:account:${row.notice}`);
    }
    default:
      return assertNever(newest);
  }
}
