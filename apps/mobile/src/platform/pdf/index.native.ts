import { newId } from '@citizenrun/shared';
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as SecureStore from 'expo-secure-store';
import * as Sharing from 'expo-sharing';

import { holdSession, sessionOwner } from '@/lib/session-generation';
import { PlatformError } from '@/platform/shared';

import { toHex } from './digest';
import { pdfFileName } from './file-name';
import {
  FormFillValuesSchema,
  REMEMBER_COUNT_KEY,
  REMEMBER_MAX_CHUNKS,
  decodeRemembered,
  encodeRemembered,
  rememberChunkKey,
} from './remember-codec';
import type { RememberedDetails } from './remember-codec';
import type {
  FillableForm,
  FormFillValues,
  PdfDocumentHandle,
  PdfFillOutcome,
  PdfModule,
  PdfOutputAction,
  PdfOutputOutcome,
} from './types';

// PM-pdf (D-174, D-334, INV-11). The values a runner typed are used only as the filler's argument:
// never logged, reported, kept in a module variable or put in a request.

/** The same on every call for a key, or iOS may not find the item. */
const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const CACHE_FOLDER = 'pdf';
// An empty file in the document directory that stands while the stored details are being changed, and on when they
// could not all be removed: until it is gone nothing of them is read.
const UNFINISHED_MARKER = 'pdf-details-unfinished-v1';
const COUNT_PATTERN = /^\d{1,3}$/;
/** expo-print's rejection when the print window closes without printing (iOS). */
const PRINT_DISMISSED = 'ERR_PRINT_INCOMPLETE';

const FILL_FAILED: PdfFillOutcome = { kind: 'failed', code: 'pdf.fill_failed' };
const WRITE_FAILED: PdfFillOutcome = { kind: 'failed', code: 'pdf.write_failed' };

/** The members of expo-file-system's Directory this module uses (SDK 58). */
type CacheDirectory = {
  readonly exists: boolean;
  create(options?: { intermediates?: boolean }): void;
  delete(): void;
};

/** The members of expo-file-system's File this module uses (SDK 58: the asynchronous `write`). */
type CacheFile = {
  readonly name: string;
  readonly uri: string;
  write(content: Uint8Array): Promise<void>;
  preview(): Promise<void>;
};

// the web type-check reads the library's web typing, whose classes declare none of these members
function cacheDirectory(...parts: string[]): CacheDirectory {
  const directory: unknown = new Directory(Paths.cache, ...parts);
  return directory as CacheDirectory;
}

function cacheFile(...parts: string[]): CacheFile {
  const file: unknown = new File(Paths.cache, ...parts);
  return file as CacheFile;
}

/** The members of expo-file-system's File the marker uses (SDK 58). */
type MarkerFile = {
  readonly exists: boolean;
  create(): void;
  delete(): void;
};

function markerFile(): MarkerFile {
  const file: unknown = new File(Paths.document, UNFINISHED_MARKER);
  return file as MarkerFile;
}

type HeldDocument = {
  directory: CacheDirectory;
  file: CacheFile;
  /** How many print and share windows read the file now. */
  uses: number;
  isDiscarded: boolean;
};

const documents = new Map<string, HeldDocument>();
let leftoversCleared = false;

/**
 * A filled form an ended process left behind holds a legal name and address: removed at the start, and before the
 * first write when that failed. A document of this process is never among them.
 */
function clearLeftovers(): void {
  if (leftoversCleared || documents.size > 0) {
    return;
  }
  try {
    const root = cacheDirectory(CACHE_FOLDER);
    if (root.exists) {
      root.delete();
    }
    leftoversCleared = true;
  } catch {
    // dropped: the next write and the next process try again
  }
}

function removeDirectory(directory: CacheDirectory): void {
  try {
    if (directory.exists) {
      directory.delete();
    }
  } catch {
    // dropped: the next process clears the folder
  }
}

async function writeDocument(
  title: string,
  filled: Uint8Array,
  isSameSession: () => boolean,
): Promise<PdfFillOutcome> {
  clearLeftovers();
  if (!isSameSession()) {
    return WRITE_FAILED;
  }
  const id = newId();
  const fileName = pdfFileName(title);
  let directory: CacheDirectory | null = null;
  try {
    directory = cacheDirectory(CACHE_FOLDER, id);
    directory.create({ intermediates: true });
    const file = cacheFile(CACHE_FOLDER, id, fileName);
    await file.write(filled);
    if (!isSameSession()) {
      removeDirectory(directory);
      return WRITE_FAILED;
    }
    documents.set(id, { directory, file, uses: 0, isDiscarded: false });
    return {
      kind: 'filled',
      document: { id, fileName: file.name, byteLength: filled.byteLength },
    };
  } catch {
    if (directory !== null) {
      removeDirectory(directory);
    }
    return WRITE_FAILED;
  }
}

async function download(url: string): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const res = await fetch(url, { method: 'GET', credentials: 'omit' });
    if (!res.ok) {
      return null;
    }
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

async function fill(
  form: FillableForm,
  values: FormFillValues,
  opts: { copies: number; packetNotice: string },
): Promise<PdfFillOutcome> {
  // What one person typed is written for nobody else.
  const isSameSession = holdSession();
  try {
    const bytes = await download(form.file.url);
    if (bytes === null) {
      return { kind: 'download_failed' };
    }
    const hash = toHex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes));
    if (hash !== form.sha256.toLowerCase()) {
      return { kind: 'changed' };
    }
    // D-164, D-195: the filler and its PDF library load only here, after the first paint
    const { fillForm } = await import('@citizenrun/shared/forms');
    const result = await fillForm(bytes, form.fieldMap, values, {
      copies: opts.copies,
      packetNotice: opts.packetNotice,
    });
    switch (result.kind) {
      case 'value_too_long':
        return { kind: 'value_too_long', source: result.source, maxLength: result.maxLength };
      case 'failed':
        return FILL_FAILED;
      case 'filled':
        return await writeDocument(form.title, result.bytes, isSameSession);
    }
  } catch {
    return FILL_FAILED;
  }
}

function errorCode(error: unknown): unknown {
  return typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
}

async function print(uri: string): Promise<PdfOutputOutcome> {
  try {
    await Print.printAsync({ uri });
    return 'done';
  } catch (error: unknown) {
    return errorCode(error) === PRINT_DISMISSED ? 'cancelled' : 'failed';
  }
}

async function show(file: CacheFile, action: PdfOutputAction): Promise<PdfOutputOutcome> {
  try {
    switch (action) {
      case 'preview':
        await file.preview();
        return 'done';
      case 'share':
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/pdf',
          UTI: 'com.adobe.pdf',
        });
        return 'done';
      case 'print':
        return await print(file.uri);
      case 'download':
        return 'unsupported';
    }
  } catch {
    return 'failed';
  }
}

async function output(
  document: PdfDocumentHandle,
  action: PdfOutputAction,
): Promise<PdfOutputOutcome> {
  const entry = documents.get(document.id);
  if (entry === undefined || entry.isDiscarded) {
    return 'failed';
  }
  entry.uses += 1;
  const outcome = await show(entry.file, action);
  entry.uses -= 1;
  // Discarded while it was being printed or shared: it goes now.
  if (documents.get(document.id)?.isDiscarded === true) discardById(document.id);
  return outcome;
}

/** Removes the document, or marks it for the end of the printing or sharing that still reads its file. */
function discardById(id: string): void {
  const entry = documents.get(id);
  if (entry === undefined) {
    return;
  }
  entry.isDiscarded = true;
  if (entry.uses > 0) {
    return;
  }
  documents.delete(id);
  removeDirectory(entry.directory);
}

function discard(document: PdfDocumentHandle): void {
  discardById(document.id);
}

function discardAll(): void {
  for (const id of [...documents.keys()]) discardById(id);
}

// The stored details have one user at a time, and each forget makes what was asked before it stale.
let detailsWork: Promise<unknown> = Promise.resolve();
let forgets = 0;
/** True when the marker could not say so: something of the details may be left. */
let isUnfinished = false;

function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const done = detailsWork.then(work);
  detailsWork = done.catch(() => undefined);
  return done;
}

/** Holds on to this moment; false once the details are to be forgotten or the session is another. */
function holdDetails(): () => boolean {
  const own = forgets;
  const isSameSession = holdSession();
  return () => own === forgets && isSameSession();
}

function isMarkedUnfinished(): boolean {
  try {
    return isUnfinished || markerFile().exists;
  } catch {
    return true;
  }
}

/** Answers whether the mark is on the device, where the next process finds it. */
function markUnfinished(): boolean {
  isUnfinished = true;
  try {
    const marker = markerFile();
    if (!marker.exists) marker.create();
    return true;
  } catch {
    return false;
  }
}

function markFinished(): void {
  try {
    const marker = markerFile();
    if (marker.exists) marker.delete();
    isUnfinished = false;
  } catch {
    // dropped: the next call removes the details once more, and the mark with them
  }
}

/** Deletes the keys and answers whether all are gone. */
async function deleteKeys(keys: readonly string[]): Promise<boolean> {
  let isGone = true;
  for (const key of keys) {
    try {
      await SecureStore.deleteItemAsync(key, SECURE_OPTIONS);
    } catch {
      isGone = false; // every other key is still removed
    }
  }
  return isGone;
}

function chunkKeys(from: number, to: number): string[] {
  const keys: string[] = [];
  for (let index = from; index < to; index += 1) keys.push(rememberChunkKey(index));
  return keys;
}

/** How many chunks are stored; null when only a look at every key can tell. */
async function storedExtent(): Promise<number | null> {
  if (isMarkedUnfinished()) {
    return null;
  }
  try {
    const count = await SecureStore.getItemAsync(REMEMBER_COUNT_KEY, SECURE_OPTIONS);
    const total = count !== null && COUNT_PATTERN.test(count) ? Number(count) : 0;
    return total < 1 || total > REMEMBER_MAX_CHUNKS ? null : total;
  } catch {
    return null;
  }
}

/** The count first, so a half-removed set is never read as whole. */
async function removeDetails(extent: number | null): Promise<boolean> {
  markUnfinished();
  const isGone = await deleteKeys([
    REMEMBER_COUNT_KEY,
    ...chunkKeys(0, extent ?? REMEMBER_MAX_CHUNKS),
  ]);
  if (isGone) markFinished();
  return isGone;
}

function forgetRemembered(): Promise<void> {
  forgets += 1;
  return inTurn(async () => {
    await removeDetails(await storedExtent());
  });
}

async function store(
  chunks: readonly string[],
  extent: number | null,
  isWanted: () => boolean,
): Promise<void> {
  const checkWanted = (): void => {
    if (!isWanted()) throw new PlatformError('pdf', 'pdf.remember_failed');
  };
  checkWanted();
  // Without the mark a save that is cut short would leave a name and an address no start looks for.
  if (!markUnfinished()) throw new PlatformError('pdf', 'pdf.remember_failed');
  const isCleared = await deleteKeys([
    REMEMBER_COUNT_KEY,
    ...chunkKeys(chunks.length, extent ?? REMEMBER_MAX_CHUNKS),
  ]);
  if (!isCleared) throw new PlatformError('pdf', 'pdf.remember_failed');
  for (const [index, chunk] of chunks.entries()) {
    checkWanted();
    await SecureStore.setItemAsync(rememberChunkKey(index), chunk, SECURE_OPTIONS);
  }
  checkWanted();
  // the count last, so a half-written set is never read as whole
  await SecureStore.setItemAsync(REMEMBER_COUNT_KEY, String(chunks.length), SECURE_OPTIONS);
  checkWanted();
  markFinished();
}

async function remember(values: FormFillValues): Promise<void> {
  const owner = sessionOwner();
  if (owner === null || !FormFillValuesSchema.safeParse(values).success) {
    throw new PlatformError('pdf', 'pdf.remember_failed');
  }
  const chunks = encodeRemembered({ owner, values });
  const isWanted = holdDetails();
  await inTurn(async () => {
    const extent = await storedExtent();
    try {
      if (chunks === null) throw new PlatformError('pdf', 'pdf.remember_failed');
      await store(chunks, extent, isWanted);
    } catch {
      await removeDetails(null);
      throw new PlatformError('pdf', 'pdf.remember_failed');
    }
  });
}

async function readRemembered(): Promise<RememberedDetails | null | 'invalid'> {
  if (isMarkedUnfinished()) {
    return 'invalid';
  }
  const count = await SecureStore.getItemAsync(REMEMBER_COUNT_KEY, SECURE_OPTIONS);
  if (count === null) {
    return null;
  }
  const total = COUNT_PATTERN.test(count) ? Number(count) : 0;
  if (total < 1 || total > REMEMBER_MAX_CHUNKS) {
    return 'invalid';
  }
  const chunks: string[] = [];
  for (let index = 0; index < total; index += 1) {
    const chunk = await SecureStore.getItemAsync(rememberChunkKey(index), SECURE_OPTIONS);
    if (chunk === null) {
      return 'invalid';
    }
    chunks.push(chunk);
  }
  return decodeRemembered(chunks) ?? 'invalid';
}

async function loadRemembered(): Promise<FormFillValues | null> {
  const isWanted = holdDetails();
  return inTurn(async () => {
    let read: RememberedDetails | null | 'invalid';
    try {
      read = await readRemembered();
    } catch {
      read = 'invalid';
    }
    const owner = sessionOwner();
    if (read === null || owner === null || !isWanted()) {
      return null;
    }
    // Unreadable, or somebody else's: neither stays on the phone.
    if (read === 'invalid' || read.owner !== owner) {
      await removeDetails(null);
      return null;
    }
    return read.values;
  });
}

function tidy(): Promise<void> {
  clearLeftovers();
  return inTurn(async () => {
    if (isMarkedUnfinished()) await removeDetails(null);
  });
}

export const pdf: PdfModule = {
  rememberSupported: true,
  outputs: { preview: true, share: true, print: true, download: false },
  fill,
  output,
  discard,
  discardAll,
  remember,
  loadRemembered,
  forgetRemembered,
  isForgetPending: isMarkedUnfinished,
  tidy,
};

export type * from './types';
