import { newId } from '@citizenrun/shared';
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as SecureStore from 'expo-secure-store';
import * as Sharing from 'expo-sharing';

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

const documents = new Map<string, { directory: CacheDirectory; file: CacheFile }>();
let leftoversCleared = false;

/** A filled form an ended process left behind holds a legal name and address: removed before the first write. */
function clearLeftovers(): void {
  if (leftoversCleared) {
    return;
  }
  leftoversCleared = true;
  try {
    const root = cacheDirectory(CACHE_FOLDER);
    if (root.exists) {
      root.delete();
    }
  } catch {
    // dropped: the next process tries again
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

async function writeDocument(title: string, filled: Uint8Array): Promise<PdfFillOutcome> {
  clearLeftovers();
  const id = newId();
  const fileName = pdfFileName(title);
  let directory: CacheDirectory | null = null;
  try {
    directory = cacheDirectory(CACHE_FOLDER, id);
    directory.create({ intermediates: true });
    const file = cacheFile(CACHE_FOLDER, id, fileName);
    await file.write(filled);
    documents.set(id, { directory, file });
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
        return await writeDocument(form.title, result.bytes);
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

async function output(
  document: PdfDocumentHandle,
  action: PdfOutputAction,
): Promise<PdfOutputOutcome> {
  const entry = documents.get(document.id);
  if (entry === undefined) {
    return 'failed';
  }
  try {
    switch (action) {
      case 'preview':
        await entry.file.preview();
        return 'done';
      case 'share':
        await Sharing.shareAsync(entry.file.uri, {
          mimeType: 'application/pdf',
          UTI: 'com.adobe.pdf',
        });
        return 'done';
      case 'print':
        return await print(entry.file.uri);
      case 'download':
        return 'unsupported';
    }
  } catch {
    return 'failed';
  }
}

function discard(document: PdfDocumentHandle): void {
  const entry = documents.get(document.id);
  if (entry === undefined) {
    return;
  }
  documents.delete(document.id);
  removeDirectory(entry.directory);
}

async function forgetRemembered(): Promise<void> {
  // the count first, so a half-removed set is never read as whole
  const keys = [REMEMBER_COUNT_KEY];
  for (let index = 0; index < REMEMBER_MAX_CHUNKS; index += 1) {
    keys.push(rememberChunkKey(index));
  }
  for (const key of keys) {
    try {
      await SecureStore.deleteItemAsync(key, SECURE_OPTIONS);
    } catch {
      // dropped: every other key is still removed
    }
  }
}

async function remember(values: FormFillValues): Promise<void> {
  if (!FormFillValuesSchema.safeParse(values).success) {
    throw new PlatformError('pdf', 'pdf.remember_failed');
  }
  const chunks = encodeRemembered(values);
  await forgetRemembered();
  if (chunks === null) {
    throw new PlatformError('pdf', 'pdf.remember_failed');
  }
  try {
    for (const [index, chunk] of chunks.entries()) {
      await SecureStore.setItemAsync(rememberChunkKey(index), chunk, SECURE_OPTIONS);
    }
    // the count last, so a half-written set is never read as whole
    await SecureStore.setItemAsync(REMEMBER_COUNT_KEY, String(chunks.length), SECURE_OPTIONS);
  } catch {
    await forgetRemembered();
    throw new PlatformError('pdf', 'pdf.remember_failed');
  }
}

async function readRemembered(): Promise<FormFillValues | null | 'invalid'> {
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
  let read: FormFillValues | null | 'invalid';
  try {
    read = await readRemembered();
  } catch {
    read = 'invalid';
  }
  if (read === 'invalid') {
    await forgetRemembered();
    return null;
  }
  return read;
}

export const pdf: PdfModule = {
  rememberSupported: true,
  outputs: { preview: true, share: true, print: true, download: false },
  fill,
  output,
  discard,
  remember,
  loadRemembered,
  forgetRemembered,
};

export type * from './types';
