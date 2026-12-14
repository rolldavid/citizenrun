import type { FollowListItem, OfficeSummary, PersonSummary, UserSummary } from '@citizenrun/shared';

import type { OfficeEntry, PersonEntry } from '@/lib/view-models/common.types';
import { buildUserEntry } from '@/lib/view-models/user-href';

import { FOLLOW_LIST_CAP } from '../data/follow-list-queries';

import type { FollowListEntry } from './user-profile.types';

type UserRowContext = { viewerId: string | null; onToggleFollow: (user: UserSummary) => void };

/** A followed person: no link for a roster-only person; no follow control (person follows come later). */
export function personEntry(person: PersonSummary): PersonEntry {
  return {
    person,
    href: person.rosterOnly ? null : `/c/${person.slug}`,
    onToggleFollow: null,
  };
}

/** E-USR-03's users as rows; a claimed user links to the person (R-158). */
export function buildFollowerEntries(
  items: readonly UserSummary[],
  ctx: UserRowContext,
): FollowListEntry[] {
  return items.map((user) => ({ kind: 'user', entry: buildUserEntry(user, ctx) }));
}

/**
 * E-USR-04's entries as rows, in the order sent. The API sends offices and unclaimed people only to
 * the list's owner (R-112); nothing is filtered here. A kind this app does not know is left out.
 */
export function buildFollowingEntries(
  items: readonly FollowListItem[],
  ctx: UserRowContext & { officeEntry: (office: OfficeSummary) => OfficeEntry },
): FollowListEntry[] {
  return items.flatMap((item): FollowListEntry[] => {
    switch (item.targetType) {
      case 'user':
        return [{ kind: 'user', entry: buildUserEntry(item.user, ctx) }];
      case 'person':
        return [{ kind: 'person', entry: personEntry(item.person) }];
      case 'office':
        return [{ kind: 'office', entry: ctx.officeEntry(item.office) }];
      default:
        return [];
    }
  });
}

/** True once a non-owner has every entry the API serves them: the first 1,000 (R-112). */
export function isCapped(input: {
  isSelf: boolean;
  loaded: number;
  nextCursor: string | null;
}): boolean {
  return !input.isSelf && input.nextCursor === null && input.loaded >= FOLLOW_LIST_CAP;
}
