/** What one press on Follow or Following came to, once the server has answered. */
export type FollowNotice = {
  following: boolean;
  /** The server's answer as it came: newer servers say in it what the press means for the chat. */
  response: unknown;
  /** Whether the session of the press is still the one the app is in. */
  isStillHere: () => boolean;
  onUndo: () => void;
};

let listener: ((notice: FollowNotice) => void) | null = null;

/** Tells the shell, which says it to the person whatever screen is open by then. */
export function reportFollow(notice: FollowNotice): void {
  if (notice.isStillHere()) listener?.(notice);
}

/** The shell listens, and no other place; the answer stops it. */
export function listenToFollows(next: (notice: FollowNotice) => void): () => void {
  listener = next;
  return () => {
    if (listener === next) listener = null;
  };
}
