import { useCallback, useSyncExternalStore } from 'react';

// The one video of a chat that plays, by the key of its message. It lives outside of the messages: they
// are drawn and dropped as the list moves, and a screen reader starts a video from the message itself.

export type Clip = {
  key: string;
  state: 'playing' | 'paused' | 'failed';
  /** The first picture of the video is on screen, so the still is no longer needed. */
  shown: boolean;
};

let clip: Clip | null = null;
const listeners = new Set<() => void>();

function set(next: Clip | null): void {
  if (next === clip) return;
  clip = next;
  for (const listener of [...listeners]) listener();
}
function change(key: string, more: Partial<Clip>): void {
  if (clip?.key === key) set({ ...clip, ...more });
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Plays this one and ends any other; the one that plays stops, and goes on after another press. */
export function pressClip(key: string): void {
  if (clip?.key !== key || clip.state === 'failed') {
    set({ key, state: 'playing', shown: false });
  } else {
    set({ ...clip, state: clip.state === 'playing' ? 'paused' : 'playing' });
  }
}
export function pauseClip(key: string): void {
  change(key, { state: 'paused' });
}
export function showClip(key: string): void {
  change(key, { shown: true });
}
/** Its still comes back, with a sentence. */
export function failClip(key: string): void {
  change(key, { state: 'failed', shown: false });
}
/** Back to the still. */
export function endClip(key: string): void {
  if (clip?.key === key) set(null);
}
/** Ends the one that plays once its message is none of these. */
export function keepClips(keys: readonly string[]): void {
  if (clip !== null && !keys.includes(clip.key)) set(null);
}

/** The clip while it is this one; null for any other. */
export function useClip(key: string): Clip | null {
  const read = useCallback(() => (clip?.key === key ? clip : null), [key]);
  return useSyncExternalStore(subscribe, read, read);
}
