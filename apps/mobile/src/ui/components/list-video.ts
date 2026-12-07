// C-List's one-player rule (PM-video, PC6A-44): which video item is active and which one loads
// ahead. Pure: the list feeds it what FlashList reports and a timer.

/** How long after the last scroll event a list counts as settled where no momentum end arrives. */
export const SCROLL_SETTLE_MS = 250; // PM-video

export type ListVideo = { key: string; url: string };
export type ListVideoState = { activeKey: string | null; preload: ListVideo | null };

export type ListVideoTracker = {
  /** One entry per item, in list order. */
  setVideos(videos: readonly (ListVideo | null)[]): void;
  /** The items at least 60% visible. */
  viewableChanged(indices: readonly number[]): void;
  /** Any scroll event. */
  scrolled(): void;
  momentumEnded(): void;
  dispose(): void;
};

export function createListVideoTracker(deps: {
  /** Returns a cancel function. */
  setTimer: (run: () => void, ms: number) => () => void;
  onChange: (state: ListVideoState) => void;
}): ListVideoTracker {
  let videos: readonly (ListVideo | null)[] = [];
  let viewable: readonly number[] = [];
  // A list that has not been scrolled is at rest, so a video in its first view plays at once.
  let settled = true;
  let cancelTimer: (() => void) | null = null;
  let state: ListVideoState = { activeKey: null, preload: null };

  function emit(next: ListVideoState): void {
    const changed = next.activeKey !== state.activeKey || next.preload?.key !== state.preload?.key;
    state = next;
    if (changed) {
      deps.onChange(next);
    }
  }

  function stopTimer(): void {
    cancelTimer?.();
    cancelTimer = null;
  }

  function entryAt(index: number): ListVideo | null {
    return videos[index] ?? null;
  }

  function settle(): void {
    settled = true;
    let active: number | null = null;
    for (const index of viewable) {
      if (entryAt(index) !== null && (active === null || index < active)) {
        active = index;
      }
    }
    if (active === null) {
      emit({ activeKey: null, preload: null });
      return;
    }
    let preload: ListVideo | null = null;
    for (let index = active + 1; index < videos.length; index += 1) {
      const entry = entryAt(index);
      if (entry !== null) {
        preload = entry;
        break;
      }
    }
    emit({ activeKey: entryAt(active)?.key ?? null, preload });
  }

  function activeIndexStillIn(indices: readonly number[]): boolean {
    return indices.some((index) => entryAt(index)?.key === state.activeKey);
  }

  return {
    setVideos: (next) => {
      videos = next;
      if (state.activeKey !== null && !next.some((entry) => entry?.key === state.activeKey)) {
        emit({ activeKey: null, preload: state.preload });
      }
      if (settled) {
        settle();
      }
    },
    viewableChanged: (indices) => {
      viewable = indices;
      // An item that leaves the view stops at once, even while the list moves.
      if (state.activeKey !== null && !activeIndexStillIn(indices)) {
        emit({ activeKey: null, preload: state.preload });
      }
      if (settled) {
        settle();
      }
    },
    scrolled: () => {
      settled = false;
      stopTimer();
      cancelTimer = deps.setTimer(() => {
        cancelTimer = null;
        settle();
      }, SCROLL_SETTLE_MS);
    },
    momentumEnded: () => {
      stopTimer();
      settle();
    },
    dispose: () => {
      stopTimer();
    },
  };
}
