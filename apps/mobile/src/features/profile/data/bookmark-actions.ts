import type { OfficeSummary } from '@citizenrun/shared';
import { useCallback, useEffect, useRef } from 'react';

import { useOfficeToggles, useRunOffice } from '@/features/office';
import type { OfficeActions } from '@/lib/view-models/common.types';
import { runStateFor } from '@/lib/view-models/run-state';

/** The OfficeActions of one bookmarked office, from the shared Run and the shared office toggles. */
export function useBookmarkActions(): (office: OfficeSummary) => OfficeActions {
  const toggles = useOfficeToggles();
  const { run } = useRunOffice();
  // Read at press time, so the answer stays one function across renders.
  const latest = useRef({ toggles, run });
  useEffect(() => {
    latest.current = { toggles, run };
  });

  return useCallback((office: OfficeSummary): OfficeActions => {
    const state = runStateFor(office, true);
    return {
      runState: state.runState,
      runUnavailable: state.runUnavailable,
      following: office.viewer.following,
      bookmarked: office.viewer.bookmarked,
      onRun: () => {
        latest.current.run(office, { openPlan: true });
      },
      onToggleFollow: () => {
        latest.current.toggles.setFollowing(office.id, !office.viewer.following);
      },
      onToggleBookmark: () => {
        latest.current.toggles.setBookmarked(office.id, !office.viewer.bookmarked);
      },
    };
  }, []);
}
