import { onSessionEnd } from '@/lib/session-generation';
import { upload } from '@/platform/upload';

import type { LocalAttachment } from './chat-types';

// What the device still holds of the photos, videos and files that were sent from it, by the key or the
// id of their message. A message that was stored goes on being drawn from here, so that nothing is
// loaded and nothing moves while the server looks at it. All of it goes with the session.

/** So many sent ones are kept at most; the oldest goes first. */
const SENT_MOST = 6;

/** `withPicked`: a copy that a phone's picker left goes as well. */
export type LocalFile = { previewUri: string; withPicked?: boolean };

type Kept = {
  local: LocalAttachment;
  /** Everything that choosing and preparing made. */
  files: readonly LocalFile[];
  isSent: boolean;
};

const kept = new Map<string, Kept>();

export function keepLocalFile(key: string, local: LocalAttachment, files: Kept['files']): void {
  kept.set(key, { local, files, isSent: false });
}

export function localFileOf(key: string | null): LocalAttachment | null {
  return key === null ? null : (kept.get(key)?.local ?? null);
}

/** Its message was not stored: whoever handed it over has it again. */
export function takeBackLocalFile(key: string): void {
  kept.delete(key);
}

/** Frees what was kept for a message. Safe to call twice. */
export function releaseLocalFile(key: string): void {
  const held = kept.get(key);
  if (held === undefined) return;
  kept.delete(key);
  upload.release(held.files);
}

/** The message is stored: its file stays for this visit, until enough others were sent after it. */
export function noteSent(key: string): void {
  const held = kept.get(key);
  if (held === undefined) return;
  kept.delete(key);
  kept.set(key, { ...held, isSent: true });
  const sent = [...kept].filter(([, { isSent }]) => isSent).map(([each]) => each);
  for (const old of sent.slice(0, Math.max(0, sent.length - SENT_MOST))) releaseLocalFile(old);
}

onSessionEnd(() => {
  for (const key of [...kept.keys()]) releaseLocalFile(key);
});
