// `filings seed`: a candidate list the owner saved by hand (OI-local-fetches), because its host
// refuses the pipeline, stored as the source's raw snapshot so `filings --from-archive` parses it.
// The snapshot is dated by the list's own fetch or archive capture, never by the day it is seeded,
// and its sidecar records each part's address, that instant and the archive capture it came from.
// A list can hold personal data (D-084): nothing here logs a path, a URL or a byte of a body.
import { readFile, stat } from 'node:fs/promises';
import { IsoInstantSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { FilingSidecarSchema, rawSnapshotKey } from './raw-snapshot.ts';
import type { FilingSidecar } from './raw-snapshot.ts';
import { mergeParts } from './state-files.ts';
import { FilingFormatError, isMultiPartSource } from './types.ts';
import type { FilingAdapter, RawPart } from './types.ts';

/** The largest file one part may be. */
export const SEED_PART_MAX_BYTES = 50_000_000;

/** A Wayback Machine capture: its fourteen-digit timestamp, an optional `id_` flag and the original address. */
const ARCHIVE_URL = /^https:\/\/web\.archive\.org\/web\/(\d{14})(?:id_)?\/(https?:\/\/.+)$/u;

/** One saved file of the list and where it came from. */
export const SeedPartSchema = z.strictObject({
  /** The saved file on this machine. Never stored or logged. */
  file: z.string().min(1).max(4096),
  /** The publisher's own address of the file (the original, not the archive). */
  url: SafeUrlSchema,
  /** The part's election label, as the source's own list names it; null when it has none. */
  label: z.string().min(1).max(300).nullable(),
  /** When the publisher's server gave these bytes: the fetch, or the archive's capture. */
  fetched_at: IsoInstantSchema,
  /** The archive capture the bytes came from, or null for a live fetch. */
  archive_url: z.string().max(4096).nullable(),
});
export type SeedPart = z.infer<typeof SeedPartSchema>;

/** The manifest `filings seed --manifest` reads: the body's extension and its parts. */
export const SeedManifestSchema = z.strictObject({
  ext: z.enum(['csv', 'html', 'txt']),
  parts: z.array(SeedPartSchema).min(1).max(500),
});
export type SeedManifest = z.infer<typeof SeedManifestSchema>;

/** A manifest the command refuses, with a fixed code that names no value of it. */
export class FilingsSeedError extends Error {
  override readonly name = 'FilingsSeedError';
}

/** The capture instant of an archive address whose original is `url`; null when it is not one. */
export function archiveCapture(archiveUrl: string, url: string): string | null {
  const match = ARCHIVE_URL.exec(archiveUrl);
  const stamp = match?.[1];
  const original = match?.[2];
  if (stamp === undefined || original === undefined) {
    return null;
  }
  const sameAddress = (a: string, b: string): boolean => {
    try {
      const x = new URL(a);
      const y = new URL(b);
      return x.host === y.host && x.pathname === y.pathname && x.search === y.search;
    } catch {
      return false;
    }
  };
  if (!sameAddress(original, url)) {
    return null;
  }
  const iso = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(8, 10)}:${stamp.slice(10, 12)}:${stamp.slice(12, 14)}.000Z`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString() !== iso ? null : iso;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * Stores the manifest's parts as one raw snapshot of `adapter`: a multi-part source's parts
 * combined with its own `combineParts`, a single-file source's one part as it is. The body's key
 * is dated by the newest part's `fetched_at`. Refuses (FilingsSeedError) a part whose archive
 * address does not name its URL and its `fetched_at`, a part dated after the run, a single-file
 * source given several parts, a body its source cannot combine, and a key already written: a raw
 * snapshot is never replaced.
 */
export async function seedFilings(
  ctx: RunContext,
  adapter: FilingAdapter,
  manifest: SeedManifest,
): Promise<{ readonly bodyKey: string; readonly sha256: string; readonly bytes: number }> {
  for (const part of manifest.parts) {
    if (
      part.archive_url !== null &&
      archiveCapture(part.archive_url, part.url) !== part.fetched_at
    ) {
      throw new FilingsSeedError('filings_seed.archive_mismatch');
    }
    if (part.fetched_at > ctx.now.toISOString()) {
      throw new FilingsSeedError('filings_seed.future_fetch');
    }
  }
  const multi = isMultiPartSource(adapter);
  if (!multi && manifest.parts.length !== 1) {
    throw new FilingsSeedError('filings_seed.single_file_source');
  }
  const parts: RawPart[] = [];
  for (const part of manifest.parts) {
    let size: number;
    try {
      const info = await stat(part.file);
      if (!info.isFile()) {
        throw new FilingsSeedError('filings_seed.not_a_file');
      }
      size = info.size;
    } catch (error) {
      if (error instanceof FilingsSeedError) {
        throw error;
      }
      throw new FilingsSeedError('filings_seed.no_file');
    }
    if (size > SEED_PART_MAX_BYTES) {
      throw new FilingsSeedError('filings_seed.too_large');
    }
    parts.push({
      url: part.url,
      label: part.label,
      fetchedAt: part.fetched_at,
      body: new Uint8Array(await readFile(part.file)),
    });
  }
  let body: Uint8Array;
  if (multi) {
    try {
      body = adapter.combineParts(parts);
    } catch (error) {
      if (error instanceof FilingFormatError) {
        throw new FilingsSeedError('filings_seed.format');
      }
      throw error;
    }
  } else {
    body = parts[0]?.body ?? new Uint8Array();
  }
  const newest = [...manifest.parts].sort((a, b) => byteOrder(b.fetched_at, a.fetched_at))[0];
  if (newest === undefined) {
    throw new FilingsSeedError('filings_seed.no_parts');
  }
  const bodyKey = rawSnapshotKey(
    adapter.state,
    adapter.id,
    new Date(newest.fetched_at),
    manifest.ext,
  );
  if ((await ctx.bucket.getBytes(bodyKey)) !== null) {
    throw new FilingsSeedError('filings_seed.key_exists');
  }
  const written = await ctx.bucket.putBytes(bodyKey, body, contentType(manifest.ext));
  const sidecar: FilingSidecar = {
    url: multi ? (manifest.parts.map((p) => p.url).sort(byteOrder)[0] ?? newest.url) : newest.url,
    fetched_at: newest.fetched_at,
    status: 200,
    etag: null,
    last_modified: null,
    sha256: written.sha256,
    bytes: written.bytes,
    ...(multi ? { parts: manifest.parts.map((p) => p.url) } : {}),
    seeded: {
      seeded_at: ctx.now.toISOString(),
      archived: manifest.parts.some((p) => p.archive_url !== null),
      parts: manifest.parts.map((p) => ({
        url: p.url,
        fetched_at: p.fetched_at,
        archive_url: p.archive_url,
      })),
    },
  };
  await ctx.bucket.putJson(sidecarKey(bodyKey), sidecar, FilingSidecarSchema);
  if (multi) {
    await mergeParts(
      ctx.bucket,
      adapter.id,
      manifest.parts.map((p) => ({ url: p.url, label: p.label, seenAt: p.fetched_at })),
      { sharedUrl: new Set(manifest.parts.map((p) => p.url)).size < manifest.parts.length },
    );
  }
  ctx.log.info('filings_seed.done', {
    source: adapter.id,
    state: adapter.state,
    parts: manifest.parts.length,
    archived: manifest.parts.filter((p) => p.archive_url !== null).length,
    bytes: written.bytes,
  });
  return { bodyKey, sha256: written.sha256, bytes: written.bytes };
}

function contentType(ext: SeedManifest['ext']): string {
  switch (ext) {
    case 'csv':
      return 'text/csv';
    case 'html':
      return 'text/html';
    case 'txt':
      return 'text/plain';
  }
}

/** The sidecar key of a body key: the same name with `.json`. */
function sidecarKey(bodyKey: string): string {
  return bodyKey.replace(/\.[a-z0-9]{1,10}$/u, '.json');
}
