// PIPE-owner-saves: a saved file's item (ruling R4), its save id and the extension of its key (A1).
import type { OwnerSaveItem } from '../lib/data-files-owner-saves.ts';

const SAVE_EXT = /^[a-z0-9]{1,8}$/;
/** The extension of a stored file whose own extension is not of the key's form. */
export const FALLBACK_EXT = 'bin';
/** The sidecar's extension, which a saved file's key never takes. */
const SIDECAR_EXT = 'json';

const patterns = new WeakMap<OwnerSaveItem, RegExp | null>();

function patternOf(item: OwnerSaveItem): RegExp | null {
  if (!patterns.has(item)) {
    patterns.set(item, item.name_pattern === null ? null : new RegExp(item.name_pattern, 'i'));
  }
  return patterns.get(item) ?? null;
}

/** A name as R4 compares it: trimmed, without case. */
function comparable(name: string): string {
  return name.trim().toLowerCase();
}

/** The state part of a folder: the two letters before any `-`. */
export function folderState(folder: string): string {
  return folder.slice(0, 2);
}

/**
 * The item a save matches (ruling R4): the folder's state part is the item's state in lower case,
 * and the name, trimmed and without case, is the item's `save_as`, one of its `also_named`, or
 * matches its `name_pattern`. The first such item in file order; null when none is.
 */
export function matchSave(
  folder: string,
  name: string,
  items: readonly OwnerSaveItem[],
): OwnerSaveItem | null {
  const state = folderState(folder);
  const wanted = comparable(name);
  for (const item of items) {
    if (item.state.toLowerCase() !== state) {
      continue;
    }
    if (
      comparable(item.save_as) === wanted ||
      item.also_named.some((other) => comparable(other) === wanted) ||
      patternOf(item)?.test(name.trim()) === true
    ) {
      return item;
    }
  }
  return null;
}

/** A file's save id: `f-` and the first 24 hex digits of its SHA-256, so one file keeps one key. */
export function saveIdOf(sha256: string): string {
  return `f-${sha256.slice(0, 24)}`;
}

/**
 * The extension of a saved file's key: the lower-case extension of its trimmed name when it is
 * one to eight letters and digits, else `bin`. `json` is the sidecar's and also gives `bin`.
 */
export function extOf(name: string): string {
  const base = name.trim().split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) {
    return FALLBACK_EXT;
  }
  const ext = base.slice(dot + 1).toLowerCase();
  return SAVE_EXT.test(ext) && ext !== SIDECAR_EXT ? ext : FALLBACK_EXT;
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  html: 'text/html',
  htm: 'text/html',
  csv: 'text/csv',
  txt: 'text/plain',
  json: 'application/json',
  xml: 'application/xml',
  zip: 'application/zip',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** The content type a sidecar records for a name, by its extension; octet-stream when unknown. */
export function contentTypeOf(name: string): string {
  const base = name.trim().split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  const ext = dot <= 0 ? '' : base.slice(dot + 1).toLowerCase();
  return CONTENT_TYPES[ext] ?? 'application/octet-stream';
}
