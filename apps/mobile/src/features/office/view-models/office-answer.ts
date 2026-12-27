import { filingWindowState } from '@citizenrun/shared';
import type { FilingWindowInput, OfficeDetail } from '@citizenrun/shared';

import type { FeedOriginEvent } from '@/lib/navigation';
import type { OfficeActions } from '@/lib/view-models/common.types';
import { runStateFor } from '@/lib/view-models/run-state';

// What the office's hook reads of the answer itself. The rest of the page's data is built with the
// page, which loads on demand (office.build.ts), so no first load carries it.

/** The feed event an office action reports when the page was opened from a feed item; null when it reports none. */
export function officeActionEvent(
  action: 'follow' | 'bookmark' | 'run',
  actions: Pick<OfficeActions, 'following' | 'bookmarked' | 'runState'>,
): FeedOriginEvent | null {
  switch (action) {
    case 'follow':
      // An unfollow reports nothing.
      return actions.following ? null : 'follow';
    case 'bookmark':
      return actions.bookmarked ? null : 'bookmark';
    case 'run':
      // Pressing a running Run opens the plan and reports nothing.
      return actions.runState === 'idle' ? 'run' : null;
    default:
      return null;
  }
}

/**
 * The window that takes Run away when it closes, in the office's own zone; null while Run is not on
 * offer or the office has no deadline.
 */
export function runWindowOf(office: OfficeDetail): FilingWindowInput | null {
  const due = office.filingDeadline;
  if (due === null || runStateFor(office, true).runState !== 'idle') {
    return null;
  }
  return {
    opensOn: null,
    closesOn: due.date,
    closesTime: due.time,
    zone: due.timezone ?? office.jurisdiction.timezone,
  };
}

/** The office as it stands at `now`: an answer kept past the closing minute reads as closed. */
export function officeAt(office: OfficeDetail, now: Date): OfficeDetail {
  const window = runWindowOf(office);
  return window !== null && filingWindowState(window, now).state === 'closed'
    ? { ...office, filingStatus: 'closed' }
    : office;
}
