import { assertNever, daysUntil, notificationDeepLink } from '@citizenrun/shared';
import type { NotificationsT } from '../email/render.ts';
import type { PushMessage } from '../push.ts';
import { PUSH_DELIVERY } from './delivery.ts';

/** What the app reads from a push (INV-46): the path it opens, the notification id and the type. */
export type PushData = { url: string; nid: string | null; t: string };

/** The facts of an office a push may name, read from current rows when sending. */
export type PushOfficeFacts = { id: string; slug: string; title: string; timezone: string | null };

/**
 * One notification row as J-notify.push hands it to the renderer. `generic` is true when the
 * recipient's open declaration on the office is private with `name_in_alerts` off;
 * `declared` is true when the recipient has an open declaration on the office.
 */
export type PushRow =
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
  | { type: 'account_notice'; id: string; notice: 'export_ready' };

/** A push ready to send, but for the token it goes to. */
export type RenderedPush = Omit<PushMessage, 'to'>;

type RenderContext = { t: NotificationsT; now: Date };

type PublicDeclarationRow = Extract<PushRow, { type: 'public_declaration' }>;
type DeadlineReminderRow = Extract<PushRow, { type: 'deadline_reminder' }>;
type DeadlineChangedRow = Extract<PushRow, { type: 'deadline_changed' }>;
type AccountNoticeRow = Extract<PushRow, { type: 'account_notice' }>;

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

function accountNoticeText(row: AccountNoticeRow, t: NotificationsT): PushText {
  return {
    title: null,
    body: t('notifications:accountNotice.exportReady', PLAIN_TEXT),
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
 * empty list, for rows of two types, for two rows of a type that is never batched, or for a
 * reminder whose day count is negative.
 */
export function renderPush(rows: readonly PushRow[], ctx: RenderContext): RenderedPush {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  switch (newest.type) {
    case 'public_declaration':
      return finish(
        publicDeclarationText(sameType(rows, 'public_declaration'), ctx.t),
        newest.type,
        newest.id,
        'n:public_declaration',
      );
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
      return finish(accountNoticeText(row, ctx.t), row.type, row.id, `n:account:${row.notice}`);
    }
    default:
      return assertNever(newest);
  }
}
