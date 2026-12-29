// Tells the hearts of Explore that the settings have saved issues. Ids in memory alone, for the person who
// saved them; nothing of it is written down or logged.
type Listener = (viewerId: string, issueIds: readonly string[]) => void;

const listeners = new Set<Listener>();

/** Calls `listener` after each save; it is asked for once, by the module that holds the hearts. */
export function onIssuesSaved(listener: Listener): void {
  listeners.add(listener);
}

export function noteIssuesSaved(viewerId: string, issueIds: readonly string[]): void {
  for (const listener of listeners) listener(viewerId, issueIds);
}
