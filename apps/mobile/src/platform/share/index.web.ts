import { newId } from '@citizenrun/shared';

import { isIssuedUrlAllowed } from '@/platform/links/issued-url';

import { shareImageUrl } from './image-url';
import type {
  IssuedFile,
  OpenedFile,
  PreparedShare,
  ShareModule,
  ShareOutcome,
  ShareRequest,
} from './types';

// PM-share and PM-share-image on the web: the Web Share API where the browser has it, else the
// clipboard and a download of the office image, fetched when the menu opens (D-184). Each action
// starts its browser call before any await, so the tap's activation is still live.

type OfficeRequest = Extract<ShareRequest, { kind: 'office' }>;

type ShareNavigator = {
  share?: (data: { url: string; title: string; files?: File[] }) => Promise<void>;
  canShare?: (data: { files?: File[] }) => boolean;
  clipboard?: { writeText?: (text: string) => Promise<void> };
};

/** A prepared office image: the file, and its blob URL once a download made one. */
type HeldImage = { file: File; blobUrl: string | null };

function browser(): ShareNavigator | null {
  return typeof navigator === 'undefined' ? null : navigator;
}

const sheet = browser();
const nativeSheetSupported =
  typeof sheet?.share === 'function' && typeof sheet.canShare === 'function';
const copySupported = typeof sheet?.clipboard?.writeText === 'function';

const images = new Map<string, HeldImage>();
const inFlight = new Set<string>();
/** Ids released while their fetch was in flight: the image is dropped as soon as it lands. */
const released = new Set<string>();

function isAbort(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  );
}

async function fetchImage(request: OfficeRequest): Promise<File | null> {
  try {
    // credentials omitted: the image request carries no session.
    const response = await fetch(shareImageUrl('', request.officeId, request.locale), {
      credentials: 'omit',
    });
    if (response.status !== 200) {
      return null;
    }
    return new File([await response.blob()], 'office.png', { type: 'image/png' });
  } catch {
    return null;
  }
}

async function prepareImage(id: string, request: OfficeRequest): Promise<PreparedShare> {
  inFlight.add(id);
  const file = await fetchImage(request);
  inFlight.delete(id);
  if (released.delete(id) || file === null) {
    return { id, request, hasImage: false };
  }
  images.set(id, { file, blobUrl: null });
  return { id, request, hasImage: true };
}

function prepare(request: ShareRequest): Promise<PreparedShare> {
  const id = newId();
  if (request.kind === 'office') {
    return prepareImage(id, request);
  }
  return Promise.resolve({ id, request, hasImage: false });
}

function heldImage(prepared: PreparedShare): HeldImage | null {
  return prepared.hasImage ? (images.get(prepared.id) ?? null) : null;
}

function canShareFiles(current: ShareNavigator, files: File[]): boolean {
  try {
    return current.canShare?.({ files }) === true;
  } catch {
    return false;
  }
}

/** Maps the browser's share promise, or its synchronous throw, to an outcome. */
function shareOutcome(start: () => Promise<void>): Promise<ShareOutcome> {
  let sharing: Promise<void>;
  try {
    sharing = start();
  } catch (error: unknown) {
    return Promise.resolve(isAbort(error) ? 'cancelled' : 'failed');
  }
  return sharing.then(
    (): ShareOutcome => 'shared',
    (error: unknown): ShareOutcome => (isAbort(error) ? 'cancelled' : 'failed'),
  );
}

// Not async: navigator.share runs in the same task as the tap (D-184).
function shareImage(prepared: PreparedShare): Promise<ShareOutcome> {
  const image = heldImage(prepared);
  const current = browser();
  if (image === null || current === null || typeof current.share !== 'function') {
    return Promise.resolve('unsupported');
  }
  const files = [image.file];
  if (!canShareFiles(current, files)) {
    return Promise.resolve('unsupported');
  }
  const { url, title } = prepared.request;
  const call = current.share;
  return shareOutcome(() => call.call(current, { files, url, title }));
}

// Not async: navigator.share runs in the same task as the tap (D-184).
function shareLink(prepared: PreparedShare): Promise<ShareOutcome> {
  const current = browser();
  if (current === null || typeof current.share !== 'function') {
    return Promise.resolve('unsupported');
  }
  const { url, title } = prepared.request;
  const call = current.share;
  return shareOutcome(() => call.call(current, { url, title }));
}

// Not async: the clipboard write starts in the same task as the tap (D-184).
function copyText(text: string): Promise<boolean> {
  const clipboard = browser()?.clipboard;
  if (typeof clipboard?.writeText !== 'function') return Promise.resolve(false);
  try {
    return clipboard.writeText(text).then(
      () => true,
      () => false,
    );
  } catch {
    return Promise.resolve(false);
  }
}

function copyLink(prepared: PreparedShare): Promise<ShareOutcome> {
  if (typeof browser()?.clipboard?.writeText !== 'function') {
    return Promise.resolve('unsupported');
  }
  return copyText(prepared.request.url).then((copied) => (copied ? 'copied' : 'failed'));
}

// Not async: the download's click runs in the same task as the tap (D-184).
function startDownload(url: string, fileName: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/**
 * The store answers the address as a download, so the page stays. No window is opened for it: the
 * address was asked for after the press, and a browser stops a window that comes that late.
 */
function saveFile({ url, fileName }: IssuedFile): Promise<'saved' | 'failed'> {
  if (!isIssuedUrlAllowed(url)) return Promise.resolve('failed');
  try {
    startDownload(url, fileName);
    return Promise.resolve('saved');
  } catch {
    return Promise.resolve('failed');
  }
}

/** A browser begins to read a download some time after the press, and does not say when it is done. */
const READ_AFTER_MS = 60_000;

function saveOpened({ uri, fileName, release }: OpenedFile): Promise<'saved' | 'failed'> {
  try {
    if (!uri.startsWith('blob:')) throw new Error('not a file of this page');
    startDownload(uri, fileName);
  } catch {
    release();
    return Promise.resolve('failed');
  }
  setTimeout(release, READ_AFTER_MS);
  return Promise.resolve('saved');
}

function downloadImage(prepared: PreparedShare): Promise<ShareOutcome> {
  const image = heldImage(prepared);
  if (image === null || typeof document === 'undefined') {
    return Promise.resolve('unsupported');
  }
  try {
    const blobUrl = image.blobUrl ?? URL.createObjectURL(image.file);
    image.blobUrl = blobUrl;
    startDownload(blobUrl, 'office.png');
    return Promise.resolve('downloaded');
  } catch {
    return Promise.resolve('failed');
  }
}

function release(prepared: PreparedShare): void {
  const image = images.get(prepared.id);
  if (image !== undefined) {
    images.delete(prepared.id);
    if (image.blobUrl !== null) {
      URL.revokeObjectURL(image.blobUrl);
    }
    return;
  }
  if (inFlight.has(prepared.id)) {
    released.add(prepared.id);
  }
}

export const share: ShareModule = {
  nativeSheetSupported,
  copySupported,
  downloadSupported: true,
  prepare,
  shareLink,
  copyLink,
  copyText,
  shareImage,
  downloadImage,
  saveFile,
  saveOpened,
  release,
};

export type * from './types';
