import { newId } from '@citizenrun/shared';

import type { PreparedShare, ShareModule, ShareOutcome } from './types';

// PM-share on the web: the Web Share API where the browser has it, else the clipboard (D-184). Each
// action starts its browser call before any await, so the tap's activation is still live.

type ShareNavigator = {
  share?: (data: { url: string; title: string }) => Promise<void>;
  canShare?: unknown;
  clipboard?: { writeText?: (text: string) => Promise<void> };
};

function browser(): ShareNavigator | null {
  return typeof navigator === 'undefined' ? null : navigator;
}

const sheet = browser();
const nativeSheetSupported =
  typeof sheet?.share === 'function' && typeof sheet.canShare === 'function';
const copySupported = typeof sheet?.clipboard?.writeText === 'function';

function isAbort(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  );
}

function prepare(request: PreparedShare['request']): Promise<PreparedShare> {
  return Promise.resolve({ id: newId(), request, hasImage: false });
}

// Not async: navigator.share runs in the same task as the tap (D-184).
function shareLink(prepared: PreparedShare): Promise<ShareOutcome> {
  const current = browser();
  if (typeof current?.share !== 'function') {
    return Promise.resolve('unsupported');
  }
  const { url, title } = prepared.request;
  let sharing: Promise<void>;
  try {
    sharing = current.share({ url, title });
  } catch (error: unknown) {
    return Promise.resolve(isAbort(error) ? 'cancelled' : 'failed');
  }
  return sharing.then(
    (): ShareOutcome => 'shared',
    (error: unknown): ShareOutcome => (isAbort(error) ? 'cancelled' : 'failed'),
  );
}

// Not async: the clipboard write starts in the same task as the tap (D-184).
function copyLink(prepared: PreparedShare): Promise<ShareOutcome> {
  const clipboard = browser()?.clipboard;
  if (typeof clipboard?.writeText !== 'function') {
    return Promise.resolve('unsupported');
  }
  let writing: Promise<void>;
  try {
    writing = clipboard.writeText(prepared.request.url);
  } catch {
    return Promise.resolve('failed');
  }
  return writing.then(
    (): ShareOutcome => 'copied',
    (): ShareOutcome => 'failed',
  );
}

export const share: ShareModule = {
  nativeSheetSupported,
  copySupported,
  prepare,
  shareLink,
  copyLink,
  // A link holds no blob.
  release: () => undefined,
};

export type * from './types';
