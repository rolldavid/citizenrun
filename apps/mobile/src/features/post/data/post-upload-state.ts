import type { PostUploadViewModel } from '../view-models/create.types';

// Deleting a post must remove it from Home synchronously, even before navigating back. Keep
// the shared snapshots separate from the upload job so reading a post needs no media picker.
let state: PostUploadViewModel = null;
let recent: readonly string[] = [];
let posted = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

export function setState(next: PostUploadViewModel): void {
  state = next;
  emit();
}

export const postUploadState = {
  getState: () => state,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  recentPostIds: () => recent,
  postedSeq: () => posted,
  forgetPost: (postId: string) => {
    if (!recent.includes(postId)) return;
    recent = recent.filter((id) => id !== postId);
    emit();
  },
  // The job publishes the new id and the cleared upload row in one notification.
  recordPost: (postId: string) => {
    recent = [postId, ...recent.filter((id) => id !== postId)];
    posted += 1;
  },
  clearRecent: () => {
    if (recent.length === 0) return;
    recent = [];
    emit();
  },
  resetForTests: () => {
    state = null;
    recent = [];
    posted = 0;
    listeners.clear();
  },
};
