import { localFileOf, releaseLocalFile } from './local-files';

// The readable copies of what was sent in private chats from this device. Each is read by two: the chats,
// until it is encrypted, and the page, while its message is on screen. It goes when both are done.

const isRead = new Set<string>();
const onScreen = new Map<string, number>();

function free(message: string): void {
  if (!isRead.has(message) || onScreen.has(message)) return;
  isRead.delete(message);
  releaseLocalFile(message);
}

/** The chats have read all of it, or do not need it any more. */
export function noteRead(message: string): void {
  isRead.add(message);
  free(message);
}

/** The page draws these. The answer is for when it does not any more. */
export function drawSentFiles(messages: readonly string[]): () => void {
  const held = messages.filter((message) => localFileOf(message) !== null);
  for (const message of held) onScreen.set(message, (onScreen.get(message) ?? 0) + 1);
  return () => {
    for (const message of held) {
      const others = (onScreen.get(message) ?? 1) - 1;
      if (others > 0) onScreen.set(message, others);
      else onScreen.delete(message);
    }
    // A page that draws anew lets go and takes hold in one step: nothing goes in between.
    void Promise.resolve().then(() => {
      for (const message of held) free(message);
    });
  };
}
