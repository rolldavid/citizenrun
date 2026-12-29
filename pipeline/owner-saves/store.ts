// PIPE-owner-saves: a matched file of the owner's folder stored once by content hash with its
// sidecar (A1), and every stored save read back from the home's `owner-saves/` prefix. A file is
// hashed and streamed byte for byte. The protected Spokane projection is
// validated and streamed from the same in-memory copy to exclude contact data.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { OwnerSaveSidecarSchema } from '@citizenrun/shared';
import type { OwnerSaveSidecar } from '@citizenrun/shared';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { contentTypeOf, extOf, saveIdOf } from './match.ts';
import type { ScannedFile } from './scan.ts';

/** The most bytes one run stores from the owner's folder; the rest waits for the next run. */
export const OWNER_SAVES_RUN_MAX_BYTES = 2_000_000_000;

/** The bytes a run may still store; shared by every store call of the run. */
export type StoreBudget = { readonly cap: number; used: number };

export function storeBudget(cap: number = OWNER_SAVES_RUN_MAX_BYTES): StoreBudget {
  return { cap, used: 0 };
}

export type StoreResult =
  | { readonly status: 'stored'; readonly sidecar: OwnerSaveSidecar }
  | { readonly status: 'present'; readonly sidecar: OwnerSaveSidecar }
  | { readonly status: 'waiting'; readonly bytes: number };

/** A stored save and the key of its file. */
export type BucketSave = { readonly sidecar: OwnerSaveSidecar; readonly objectKey: string };

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

/** The instant a file was saved: its modification time, never after the run. */
function savedAt(file: ScannedFile, now: Date): string {
  const at = file.mtime.getTime() > now.getTime() ? now : file.mtime;
  return at.toISOString();
}

async function existingSidecar(ctx: RunContext, key: string): Promise<OwnerSaveSidecar | null> {
  try {
    return await ctx.bucket.getJson(key, OwnerSaveSidecarSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      // A broken sidecar is written again below.
      ctx.log.warn('owner_saves.sidecar_invalid', { key });
      return null;
    }
    throw error;
  }
}

/**
 * Stores a matched file of the owner's folder at `owner-saves/<folder>/f-<hash>.<ext>` with its
 * sidecar (`via: 'folder'`), unless its sidecar is already there. A file that would take the run
 * past `budget.cap` is not stored: it waits for the next run.
 */
export async function storeLocalSave(
  ctx: RunContext,
  file: ScannedFile,
  budget: StoreBudget,
): Promise<StoreResult> {
  let projection: Buffer | undefined;
  if (file.folder === 'wa-spokane' || /^spokane-pco-.*\.json$/iu.test(file.name.trim())) {
    const { spokane, spokaneLimit, parseSpokane } =
      await import('../sources/state-local-rosters/wa-spokane.ts');
    if (file.folder !== spokane.folder || file.bytes > spokaneLimit)
      throw Error('Only the prepared Spokane roster is allowed');
    projection = await readFile(file.path);
    if (projection.length !== file.bytes || !parseSpokane(projection, file.name))
      throw Error('Invalid Spokane roster projection');
  }
  if (file.folder === 'ks-conservation' || /^ks-conservation-.*\.json$/iu.test(file.name.trim())) {
    const { ksConservation, ksConservationLimit, parseKsConservation } =
      await import('../sources/state-local-rosters/ks-conservation.ts');
    if (file.folder !== ksConservation.folder || file.bytes > ksConservationLimit)
      throw Error('Only the prepared Kansas conservation roster is allowed');
    projection = await readFile(file.path);
    if (projection.length !== file.bytes || !parseKsConservation(projection, file.name))
      throw Error('Invalid Kansas conservation roster projection');
  }
  if (file.folder === 'ks-watershed' || /^ks-watershed-.*\.json$/iu.test(file.name.trim())) {
    const { ksWatershed, ksWatershedLimit, parseKsWatershed } =
      await import('../sources/state-local-rosters/ks-watershed.ts');
    if (file.folder !== ksWatershed.folder || file.bytes > ksWatershedLimit)
      throw Error('Only the prepared Kansas watershed roster is allowed');
    projection = await readFile(file.path);
    if (projection.length !== file.bytes || !parseKsWatershed(projection, file.name))
      throw Error('Invalid Kansas watershed roster projection');
  }
  if (
    file.folder === 'sd-townships' ||
    file.folder === 'nd-townships' ||
    file.folder === 'mn-townships' ||
    /^(?:sd|nd|mn)-[a-z-]+-townships-.*\.json$/iu.test(file.name.trim())
  ) {
    const { PLAINS_TOWNSHIP_FOLDERS, plainsTownshipsJsonLimit, parsePlainsTownships } =
      await import('../sources/state-local-rosters/plains-townships-save.ts');
    if (!PLAINS_TOWNSHIP_FOLDERS.has(file.folder) || file.bytes > plainsTownshipsJsonLimit)
      throw Error('Only prepared Plains township rosters are allowed');
    projection = await readFile(file.path);
    if (projection.length !== file.bytes || !parsePlainsTownships(projection, file.name))
      throw Error('Invalid Plains township roster projection');
  }
  const sha256 = projection
    ? createHash('sha256').update(projection).digest('hex')
    : await sha256Of(file.path);
  const saveId = saveIdOf(sha256);
  const sidecarKey = bucketKeys.ownerSaveSidecar(file.folder, saveId);
  const present = await existingSidecar(ctx, sidecarKey);
  if (present !== null) {
    return { status: 'present', sidecar: present };
  }
  if (budget.used + file.bytes > budget.cap) {
    return { status: 'waiting', bytes: file.bytes };
  }
  const contentType = contentTypeOf(file.name);
  const written = await ctx.bucket.putStream(
    bucketKeys.ownerSave(file.folder, saveId, extOf(file.name)),
    projection ? Readable.from([projection]) : createReadStream(file.path),
    contentType,
  );
  if (written.sha256 !== sha256 || written.bytes !== file.bytes) {
    throw new Error('a saved file changed while it was being stored');
  }
  budget.used += written.bytes;
  const sidecar: OwnerSaveSidecar = {
    version: 1,
    save_id: saveId,
    folder: file.folder,
    name: file.name,
    sha256,
    bytes: written.bytes,
    content_type: contentType,
    saved_at: savedAt(file, ctx.now),
    via: 'folder',
  };
  await ctx.bucket.putJson(sidecarKey, sidecar, OwnerSaveSidecarSchema);
  return { status: 'stored', sidecar };
}

/** A sidecar's key ends so; a saved file's extension never reaches it (PIPE-bucket-layout). */
const SIDECAR_SUFFIX = '.meta.json';

/**
 * `<folder>/<save id>` of a key under `owner-saves/`, and whether it is the sidecar
 * (`<save id>.meta.json`) or the saved file (`<save id>.<ext>`); null for any other key.
 */
function keyParts(
  key: string,
  prefix: string,
): { group: string; folder: string; saveId: string; sidecar: boolean } | null {
  const rest = key.slice(prefix.length).split('/');
  if (rest.length !== 2) {
    return null;
  }
  const [folder = '', file = ''] = rest;
  const sidecar = file.endsWith(SIDECAR_SUFFIX);
  const end = sidecar ? file.length - SIDECAR_SUFFIX.length : file.lastIndexOf('.');
  if (end <= 0) {
    return null;
  }
  const saveId = file.slice(0, end);
  return { group: `${folder}/${saveId}`, folder, saveId, sidecar };
}

/**
 * Every save under `owner-saves/`: each sidecar that parses and names its own key, with the key of
 * its file. An invalid sidecar, or one whose file is missing, is logged by key and skipped.
 */
export async function listBucketSaves(ctx: RunContext): Promise<BucketSave[]> {
  const prefix = bucketKeys.ownerSavesPrefix();
  const sidecars: { key: string; folder: string; saveId: string; group: string }[] = [];
  const objects = new Map<string, string>();
  for await (const info of ctx.bucket.list(prefix)) {
    const parts = keyParts(info.key, prefix);
    if (parts === null) {
      continue;
    }
    if (parts.sidecar) {
      sidecars.push({
        key: info.key,
        folder: parts.folder,
        saveId: parts.saveId,
        group: parts.group,
      });
    } else {
      objects.set(parts.group, info.key);
    }
  }
  const saves: BucketSave[] = [];
  for (const entry of sidecars) {
    let sidecar: OwnerSaveSidecar | null;
    try {
      sidecar = await ctx.bucket.getJson(entry.key, OwnerSaveSidecarSchema);
    } catch (error) {
      if (!(error instanceof BucketJsonError)) {
        throw error;
      }
      sidecar = null;
    }
    if (sidecar === null || sidecar.folder !== entry.folder || sidecar.save_id !== entry.saveId) {
      ctx.log.warn('owner_saves.sidecar_invalid', { key: entry.key });
      continue;
    }
    const objectKey = objects.get(entry.group);
    if (objectKey === undefined) {
      ctx.log.warn('owner_saves.object_missing', { key: entry.key });
      continue;
    }
    saves.push({ sidecar, objectKey });
  }
  return saves;
}
