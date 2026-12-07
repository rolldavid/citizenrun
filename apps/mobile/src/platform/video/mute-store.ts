// PM-video's app-wide mute state: one value in memory, true at every launch and never stored (D-543).

export type MuteStore = {
  get: () => boolean;
  set: (muted: boolean) => void;
  subscribe: (listener: () => void) => () => void;
  /** Back to muted: the app went to the background or the page was hidden. */
  resetToMuted: () => void;
};

export function createMuteStore(): MuteStore {
  let muted = true;
  const listeners = new Set<() => void>();

  function set(next: boolean): void {
    if (next === muted) {
      return;
    }
    muted = next;
    for (const listener of [...listeners]) {
      listener();
    }
  }

  return {
    get: () => muted,
    set,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    resetToMuted: () => {
      set(true);
    },
  };
}
