import { setWayRemoved, useWayRemoved } from '../data/system-state';

function onTold(): void {
  setWayRemoved(false);
}

/** Whether to say that the session ended with a way to sign in, and what to call once it was said. */
export function useWayRemovedNotice(): { waiting: boolean; onTold: () => void } {
  return { waiting: useWayRemoved(), onTold };
}
