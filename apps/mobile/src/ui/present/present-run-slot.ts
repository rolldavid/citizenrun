import { assertNever, sentOrNull } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { unavailableLabel } from '@citizenrun/shared/pages/office-run';

import type { OfficeActions } from '@/lib/view-models/common.types';
import type { RunSlot } from '@/ui/components/action-row';

/**
 * The Run slot of C-ActionRow from what the view-model decided. An unavailable Run says why; one
 * with no reason is a programming error and throws.
 */
export function presentRunSlot(
  actions: Pick<OfficeActions, 'runState' | 'runUnavailable'>,
  t: TFunction,
): RunSlot {
  switch (actions.runState) {
    case 'idle':
      return { state: 'idle' };
    case 'running':
      return { state: 'running' };
    case 'unavailable':
      if (actions.runUnavailable === null) {
        throw new Error('An unavailable Run needs its reason.');
      }
      return { state: 'unavailable', label: unavailableLabel(actions.runUnavailable, t) };
    default:
      return assertNever(actions.runState);
  }
}

/**
 * Follow and bookmark of C-ActionRow. An office whose government has ended takes neither from
 * anyone new: a control that is on stays, so it can be undone, and one that is off is not offered
 * (D-1111).
 */
export function presentOfficeToggles(
  office: Pick<OfficeSummary, 'endedOn'>,
  actions: Pick<OfficeActions, 'following' | 'bookmarked' | 'onToggleFollow' | 'onToggleBookmark'>,
): {
  following: boolean;
  bookmarked: boolean;
  onToggleFollow: (() => void) | null;
  onToggleBookmark: (() => void) | null;
} {
  const { following, bookmarked, onToggleFollow, onToggleBookmark } = actions;
  const offered = sentOrNull(office.endedOn) === null;
  return {
    following,
    bookmarked,
    onToggleFollow: offered || following ? onToggleFollow : null,
    onToggleBookmark: offered || bookmarked ? onToggleBookmark : null,
  };
}
