import { assertNever, localDateTimeIn, notificationDeepLink } from '@citizenrun/shared';
import type {
  ActivityRoomRef,
  NotificationView,
  NotificationsPage,
  PersonSummary,
  UserSummary,
} from '@citizenrun/shared';

import type { Href, Paged } from '@/lib/view-models/common.types';

import type { ActivityRow } from './activity.types';

/** What a chat between many is called: a group by its name, a discussion by its office or person. */
export function roomNameOf(room: ActivityRoomRef): string | null {
  return room.kind === 'group' ? room.name : (room.subject?.name ?? null);
}

/** The kinds this build draws; an unknown kind is not drawn. */
export function isShownInActivity(n: NotificationView): boolean {
  switch (n.type) {
    case 'public_declaration':
      // A row whose declarer is no longer visible has nobody to name.
      return n.actors.length > 0;
    case 'deadline_reminder':
    case 'deadline_unsettled':
    case 'deadline_changed':
    case 'government_ends':
    case 'follow':
    case 'report_outcome':
    case 'help_offer':
    case 'new_filing':
    case 'candidacy_changed':
    case 'claim_prompt':
    case 'claim_decision':
    case 'new_registration':
    case 'result_certified':
    case 'holder_changed':
      return true;
    case 'account_notice':
      switch (n.notice) {
        case 'suspended':
        case 'restored':
        case 'content_removed':
        case 'profile_reset':
        case 'export_ready':
        case 'links_approved':
        case 'links_rejected':
        case 'chat_removed':
        case 'chat_read_only':
        case 'way_in_added':
        case 'way_in_removed':
          return true;
        case 'post_failed':
          return false;
        default:
          // A notice this build does not know.
          return false;
      }
    case 'new_vote':
      return n.vote !== null;
    case 'new_money':
      return n.totalReceiptsCents !== null;
    case 'new_chat':
    case 'group_invited':
      return n.actors.length > 0;
    case 'discussion_added':
      return n.discussionCount > 1 || roomNameOf(n.room) !== null;
    case 'room_reply':
      return n.actors.length > 0 && roomNameOf(n.room) !== null;
    // The notices of the feed, which left the app (D-1175).
    case 'like':
    case 'comment':
    case 'reply':
    case 'repost':
    case 'tag':
      return false;
    default:
      // A type this build does not know is not drawn, nor an admin alert (D-801).
      return false;
  }
}

/**
 * The row's deep link, the one the push of the same type opens. The Activity list is the viewer's
 * own, so it never takes the generic form.
 */
export function activityHref(n: NotificationView): Href | null {
  if (!isShownInActivity(n)) return null;
  switch (n.type) {
    case 'public_declaration':
      return notificationDeepLink({ type: n.type, officeSlug: n.office.slug, generic: false });
    case 'deadline_reminder':
    case 'deadline_unsettled':
      return notificationDeepLink({
        type: 'deadline_reminder',
        officeSlug: n.office.slug,
        declared: n.declarationId !== null,
        generic: false,
      });
    case 'deadline_changed':
    case 'government_ends':
      return notificationDeepLink({ type: n.type, officeSlug: n.office.slug, generic: false });
    case 'result_certified':
    case 'holder_changed':
      return notificationDeepLink({
        type: n.type,
        officeSlug: n.officeCount > 1 ? null : n.office.slug,
      });
    case 'like':
    case 'comment':
    case 'reply':
    case 'tag':
    case 'repost':
      return null; // never shown
    case 'follow': {
      // The newest follower: a grouped row links to that one too.
      const actor = n.actors[0];
      return actor === undefined
        ? null
        : notificationDeepLink({ type: 'follow', actorHandle: actor.handle });
    }
    case 'report_outcome':
      return notificationDeepLink({ type: 'report_outcome' });
    case 'account_notice':
      if (n.notice === 'links_approved' || n.notice === 'links_rejected') {
        // The row carries the person's id, not a person: the person route takes an id as well as
        // a slug (E-PPL-01).
        return n.subjectType === 'person'
          ? notificationDeepLink({
              type: 'account_notice',
              notice: n.notice,
              personSlug: n.subjectId,
            })
          : null;
      }
      return notificationDeepLink({ type: 'account_notice', notice: n.notice, personSlug: null });
    case 'help_offer':
      return notificationDeepLink({
        type: 'help_offer',
        actorHandle: n.actorCount === 1 ? (n.actors[0]?.handle ?? null) : null,
      });
    case 'new_filing':
    case 'claim_prompt':
    case 'new_registration':
    case 'candidacy_changed':
      return notificationDeepLink({ type: n.type, personSlug: n.person.slug, generic: false });
    case 'new_chat':
      return notificationDeepLink({ type: n.type, conversationId: n.conversationId });
    case 'group_invited':
      return notificationDeepLink({ type: n.type });
    case 'discussion_added':
      return notificationDeepLink({
        type: n.type,
        roomId: n.discussionCount > 1 ? null : n.room.id,
      });
    case 'room_reply':
      return notificationDeepLink({ type: n.type, room: { kind: n.room.kind, id: n.room.id } });
    case 'claim_decision':
      return notificationDeepLink({ type: 'claim_decision', personSlug: n.person.slug });
    case 'new_vote':
    case 'new_money':
      return notificationDeepLink({ type: n.type, personSlug: n.person.slug });
    default:
      return assertNever(n);
  }
}

/** Follow back on a single new follower (E-USR-05); a claim prompt's action is claimActionOf's. */
export function activityAction(
  n: NotificationView,
  onToggleFollow: (user: UserSummary) => void,
): ActivityRow['action'] {
  if (n.type !== 'follow' || n.actorCount !== 1) return null;
  const actor = n.actors[0];
  if (actor === undefined) return null;
  return {
    kind: 'follow',
    following: actor.viewer.following,
    onToggle: () => {
      onToggleFollow(actor);
    },
  };
}

export type ClaimPrompt = Extract<NotificationView, { type: 'claim_prompt' }>;
export type ClaimAction = Extract<NonNullable<ActivityRow['action']>, { kind: 'claim' }>;

/** At most this many people of the loaded claim prompts have their claim state read (E-PPL-01). */
export const CLAIM_LOOKUP_MAX = 5;

export type ClaimLookup =
  | { claimStatus: 'pending' | 'approved' | 'rejected' | 'revoked' | null; claimsOn: boolean }
  | 'unknown';

/** The status of one claim_prompt row's action (SCR-activity); null when it offers none. */
export function claimActionStatus(
  person: PersonSummary,
  lookup: ClaimLookup,
): 'idle' | 'sent' | null {
  if (person.claimed) return null;
  if (lookup === 'unknown') return 'idle';
  if (!lookup.claimsOn) return null;
  switch (lookup.claimStatus) {
    case null:
      return 'idle';
    case 'pending':
      return 'sent';
    case 'approved':
    case 'rejected':
    case 'revoked':
      return null;
    default:
      return assertNever(lookup.claimStatus);
  }
}

/**
 * "This is me" on a claim prompt (D-798): an idle press asks the person page for its claim dialog
 * and opens that page; it sends nothing and leaves the prompt as it is. A sent press does nothing.
 */
export function claimActionOf(
  n: ClaimPrompt,
  lookup: ClaimLookup,
  openClaimDialog: (personId: string, href: Href) => void,
): ClaimAction | null {
  const status = claimActionStatus(n.person, lookup);
  if (status === null) return null;
  const href = activityHref(n);
  return {
    kind: 'claim',
    status,
    onPress: () => {
      if (status !== 'idle' || href === null) return;
      openClaimDialog(n.person.id, href);
    },
  };
}

/**
 * The distinct people of the loaded claim prompts whose claim state is read: the first page's
 * pinned rows first, then every page's items in list order, at most CLAIM_LOOKUP_MAX.
 */
export function claimPromptPeople(pages: readonly NotificationsPage[]): PersonSummary[] {
  const rows = loadedRows(pages);
  const people: PersonSummary[] = [];
  const seen = new Set<string>();
  for (const n of rows) {
    if (people.length === CLAIM_LOOKUP_MAX) break;
    if (n.type !== 'claim_prompt' || seen.has(n.person.id)) continue;
    seen.add(n.person.id);
    people.push(n.person);
  }
  return people;
}

/** The calendar day ('YYYY-MM-DD') of an instant in the given zone, never the host's. */
export function localDayOf(iso: string, zone: string): string {
  return localDateTimeIn(zone, new Date(iso)).date;
}

type RowCallbacks = {
  onOpen: (n: NotificationView) => void;
  onToggleFollow: (user: UserSummary) => void;
  claimAction: (n: ClaimPrompt) => ClaimAction | null;
};

function rowOf(n: NotificationView, callbacks: RowCallbacks): ActivityRow {
  return {
    notification: n,
    href: activityHref(n),
    action:
      n.type === 'claim_prompt'
        ? callbacks.claimAction(n)
        : activityAction(n, callbacks.onToggleFollow),
    onOpen: () => {
      callbacks.onOpen(n);
    },
  };
}

/** The pinned rows of the first page apart; every page's items grouped by local day, newest day first. */
export function buildActivity(input: {
  pages: readonly NotificationsPage[];
  zone: string;
  onOpen: (n: NotificationView) => void;
  onToggleFollow: (user: UserSummary) => void;
  /** The action of every claim_prompt row, wherever it sits; never called for another type. */
  claimAction: (n: ClaimPrompt) => ClaimAction | null;
}): { pinned: ActivityRow[]; days: { date: string; rows: ActivityRow[] }[] } {
  const first = input.pages[0];
  const pinned = (first?.pinned ?? []).filter(isShownInActivity).map((n) => rowOf(n, input));
  const byDay = new Map<string, ActivityRow[]>();
  for (const page of input.pages) {
    for (const n of page.items) {
      if (!isShownInActivity(n)) continue;
      const date = localDayOf(n.createdAt, input.zone);
      const rows = byDay.get(date);
      if (rows === undefined) {
        byDay.set(date, [rowOf(n, input)]);
      } else {
        rows.push(rowOf(n, input));
      }
    }
  }
  const days = [...byDay.entries()]
    .map(([date, rows]) => ({ date, rows }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return { pinned, days };
}

/** Every row of the loaded pages, the pinned ones of the first page among them. */
export function loadedRows(pages: readonly NotificationsPage[]): NotificationView[] {
  return [...(pages[0]?.pinned ?? []), ...pages.flatMap((page) => page.items)];
}

/** The newest id of the rows given, up to which "Mark all as read" reaches; null with none. */
export function newestId(rows: readonly NotificationView[]): string | null {
  // The text of two version 7 ids sorts as their times do.
  return rows.reduce<string | null>(
    (newest, { id }) => (newest === null || id > newest ? id : newest),
    null,
  );
}

/** The list's status from its infinite query, the first rule that applies. */
export function activityListStatus(q: {
  hasPages: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
}): Paged<never>['status'] {
  if (!q.hasPages) return 'loading';
  if (q.isFetchingNextPage) return 'loadingMore';
  if (q.isFetchNextPageError) return 'moreFailed';
  if (!q.hasNextPage) return 'end';
  return 'ready';
}
