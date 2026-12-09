import type { UserSummary } from '@citizenrun/shared';

import type { Href, UserEntry } from '@/lib/view-models/common.types';

/** Where a user's name leads: the person they own when there is one (R-158), else their profile. */
export function userHref(user: Pick<UserSummary, 'handle' | 'claimedPerson'>): Href {
  return user.claimedPerson === null ? `/u/${user.handle}` : `/c/${user.claimedPerson.slug}`;
}

/** A user as a row of a list hands it over; no follow control for a visitor or for the viewer's own row. */
export function buildUserEntry(
  user: UserSummary,
  input: { viewerId: string | null; onToggleFollow: (user: UserSummary) => void },
): UserEntry {
  const canFollow = input.viewerId !== null && input.viewerId !== user.id;
  return {
    user,
    href: userHref(user),
    onToggleFollow: canFollow
      ? () => {
          input.onToggleFollow(user);
        }
      : null,
  };
}
