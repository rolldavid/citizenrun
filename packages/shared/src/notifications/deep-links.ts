// The app path a notification, push or email opens, and when an alert about a declaration stays
// generic.
import { assertNever } from '../errors.ts';
import type { AccountNoticeKind } from '../jobs.ts';
import { officeSectionPath } from '../office/section-address.ts';

/** What a deep link is built from, per notification type; `generic` is true when the alert stays generic. */
export type DeepLinkInput =
  | { type: 'like' | 'comment' | 'reply' | 'tag'; postId: string }
  | { type: 'repost'; originalId: string }
  | { type: 'follow'; actorHandle: string }
  // Null for the offers of several people.
  | { type: 'help_offer'; actorHandle: string | null }
  | {
      type: 'new_filing' | 'claim_prompt' | 'new_registration' | 'candidacy_changed';
      personSlug: string;
      generic: boolean;
    }
  | { type: 'new_vote' | 'new_money'; personSlug: string }
  // Null for a row that stands for many offices.
  | { type: 'result_certified' | 'holder_changed'; officeSlug: string | null }
  | { type: 'public_declaration'; officeSlug: string; generic: boolean }
  | { type: 'deadline_reminder'; officeSlug: string; declared: boolean; generic: boolean }
  | { type: 'deadline_changed' | 'government_ends'; officeSlug: string; generic: boolean }
  | { type: 'claim_decision'; personSlug: string }
  | { type: 'report_outcome' }
  | { type: 'account_notice'; notice: AccountNoticeKind; personSlug: string | null }
  | { type: 'admin_alert' }
  | { type: 'message' | 'new_chat'; conversationId: string }
  | { type: 'group_invited' }
  // Null for the discussions or the answers of several rooms.
  | { type: 'discussion_added'; roomId: string | null }
  | { type: 'room_reply'; room: { kind: 'group' | 'discussion'; id: string } | null }
  | { type: 'group_active'; roomId: string };

// A generic alert names no office or person, so it opens the viewer's own profile.
const GENERIC_PATH = '/profile';

/** The viewer's own list of whom and what they follow, open on their profile. */
export const FOLLOWING_PATH = '/profile?list=following';

/** The list of a person's chats. */
const CHATS_PATH = '/chats';

function roomPath(kind: 'group' | 'discussion', id: string): string {
  return `${CHATS_PATH}/${kind}/${segment(id)}`;
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

function accountNoticePath(notice: AccountNoticeKind, personSlug: string | null): string {
  switch (notice) {
    case 'suspended':
    case 'restored':
    case 'export_ready':
      return '/settings';
    case 'way_in_added':
    case 'way_in_requested':
    case 'way_in_removed':
    case 'way_in_not_added':
      return '/settings/account';
    case 'content_removed':
    case 'post_failed':
    case 'chat_removed':
    case 'chat_read_only':
      return '/activity';
    case 'profile_reset':
      return '/profile';
    case 'links_approved':
    case 'links_rejected':
      if (personSlug === null) {
        throw new RangeError('A links notice needs its person.');
      }
      return `/c/${segment(personSlug)}`;
    default:
      return assertNever(notice);
  }
}

/** The app path a notification or push opens; RangeError for a links notice without its person. */
export function notificationDeepLink(input: DeepLinkInput): string {
  if ('generic' in input && input.generic) {
    return GENERIC_PATH;
  }
  switch (input.type) {
    case 'like':
    case 'comment':
    case 'reply':
    case 'tag':
      return `/p/${segment(input.postId)}`;
    case 'repost':
      return `/p/${segment(input.originalId)}`;
    case 'follow':
      return `/u/${segment(input.actorHandle)}`;
    case 'help_offer':
      // The own profile has the list of all who offered.
      return input.actorHandle === null ? '/profile' : `/u/${segment(input.actorHandle)}`;
    case 'new_filing':
    case 'claim_prompt':
    case 'new_registration':
    case 'candidacy_changed':
    case 'claim_decision':
      return `/c/${segment(input.personSlug)}`;
    case 'new_vote':
      return `/c/${segment(input.personSlug)}/record`;
    case 'new_money':
      return `/c/${segment(input.personSlug)}/funding`;
    case 'result_certified':
      return input.officeSlug === null
        ? FOLLOWING_PATH
        : officeSectionPath(segment(input.officeSlug), 'results');
    case 'holder_changed':
      return input.officeSlug === null ? FOLLOWING_PATH : `/office/${segment(input.officeSlug)}`;
    case 'public_declaration':
      return `/office/${segment(input.officeSlug)}`;
    case 'deadline_reminder':
      return input.declared
        ? `/office/${segment(input.officeSlug)}/run`
        : `/office/${segment(input.officeSlug)}`;
    case 'deadline_changed':
    case 'government_ends':
      return `/office/${segment(input.officeSlug)}/run`;
    case 'report_outcome':
      return '/activity';
    case 'account_notice':
      return accountNoticePath(input.notice, input.personSlug);
    case 'admin_alert':
      return '/admin/queue';
    case 'message':
    case 'new_chat':
      return `/messages/${segment(input.conversationId)}`;
    case 'group_invited':
      return `${CHATS_PATH}/requests`;
    case 'discussion_added':
      return input.roomId === null ? CHATS_PATH : roomPath('discussion', input.roomId);
    case 'room_reply':
      return input.room === null ? CHATS_PATH : roomPath(input.room.kind, input.room.id);
    case 'group_active':
      return roomPath('group', input.roomId);
    default:
      return assertNever(input);
  }
}

/** True when pushes and emails about this declaration stay generic: it is private and name_in_alerts is off; false for null. */
export function usesGenericAlert(
  declaration: { isPublic: boolean; nameInAlerts: boolean } | null,
): boolean {
  if (declaration === null) {
    return false;
  }
  return !declaration.isPublic && !declaration.nameInAlerts;
}
