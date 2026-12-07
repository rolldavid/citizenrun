// PIPE-local-bodies step 8 (D-333, D-942): a local official found through Wikidata, or
// matched to its item, may carry the Commons file its item's `P18` names, checked and recorded
// exactly as the Commons check of PIPE-people-photos. No other photo source is used.
import { PhotoRecordSchema } from '@citizenrun/shared';
import type { BPerson, PhotoRecord } from '@citizenrun/shared';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { commonsFileInfo, commonsRecord } from '../../sources/wikimedia.ts';
import type { CommonsInfo, PhotoRejectReason } from '../../sources/wikimedia.ts';
import { ASSET_PREFIX, storePhoto } from '../people/photos.ts';

/** A person and the Commons file their Wikidata item's `P18` names (without `File:`). */
export type LocalPhotoRequest = {
  readonly personKey: string;
  readonly personQid: string;
  readonly photoFile: string;
};

/** The photo a request gives, or why none; `reused` when the previous photo was kept. */
export type LocalPhotoOutcome = {
  readonly personKey: string;
  readonly photo: PhotoRecord | null;
  readonly rejected: PhotoRejectReason | null;
  readonly reused: boolean;
};

/** A reason that says nothing about the file: the previous photo is kept when there is one. */
const INCOMPLETE: ReadonlySet<PhotoRejectReason> = new Set(['daily_cap', 'fetch_failed']);

function refusal(result: {
  kind: string;
  reason?: string;
  status?: number | null;
}): PhotoRejectReason {
  if (result.kind === 'disallowed' && result.reason === 'daily_cap') {
    return 'daily_cap';
  }
  if (result.kind === 'error' && (result.status === 404 || result.status === 410)) {
    return 'missing';
  }
  return 'fetch_failed';
}

async function fetchImage(
  ctx: RunContext,
  url: string,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; reason: PhotoRejectReason }> {
  const result = await ctx.fetcher.fetch({ url, class: 'api' });
  if (result.kind !== 'ok') {
    return { ok: false, reason: refusal(result) };
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  return bytes === null ? { ok: false, reason: 'fetch_failed' } : { ok: true, bytes };
}

async function one(
  ctx: RunContext,
  request: LocalPhotoRequest,
  info: CommonsInfo | 'missing' | undefined,
  previous: PhotoRecord | null,
): Promise<LocalPhotoOutcome> {
  const none = (reason: PhotoRejectReason): LocalPhotoOutcome => {
    const keep = previous !== null && INCOMPLETE.has(reason);
    return {
      personKey: request.personKey,
      photo: keep ? previous : null,
      rejected: reason,
      reused: keep,
    };
  };
  if (info === undefined) {
    return none('fetch_failed');
  }
  if (info === 'missing') {
    return none('missing');
  }
  const checked = commonsRecord(info);
  if (!checked.ok) {
    return none(checked.reason);
  }
  if (
    previous !== null &&
    previous.source_url === checked.record.source_url &&
    previous.license === checked.record.license
  ) {
    return { personKey: request.personKey, photo: previous, rejected: null, reused: true };
  }
  const image = await fetchImage(ctx, info.thumbUrl ?? info.url);
  if (!image.ok) {
    return none(image.reason);
  }
  const stored = await storePhoto(ctx, image.bytes);
  if (stored === null) {
    return none('decode');
  }
  const photo = PhotoRecordSchema.parse({
    ...checked.record,
    asset: stored.asset,
    width: stored.width,
    height: stored.height,
    retrieved_at: ctx.now.toISOString(),
  });
  return { personKey: request.personKey, photo, rejected: null, reused: false };
}

/**
 * The photo of each request, in request order: the Commons record of its file (50 files a request),
 * the image stored once under its SHA-256. `previous` is each person's photo in the stage's last
 * output: a file whose source and licence are unchanged is kept with no download, and a request that
 * could not be made keeps it too.
 */
export async function localPhotos(
  ctx: RunContext,
  requests: readonly LocalPhotoRequest[],
  previous: ReadonlyMap<string, PhotoRecord> = new Map(),
): Promise<readonly LocalPhotoOutcome[]> {
  if (requests.length === 0) {
    return [];
  }
  const infos = await commonsFileInfo(
    ctx,
    requests.map((request) => request.photoFile),
  );
  const out: LocalPhotoOutcome[] = [];
  for (const request of requests) {
    out.push(
      await one(
        ctx,
        request,
        infos.get(request.photoFile),
        previous.get(request.personKey) ?? null,
      ),
    );
  }
  return out;
}

/** One Wikidata person's photo from its `P18` file (D-333, D-942), or why there is none. */
export async function localPhoto(
  ctx: RunContext,
  personQid: string,
  photoFile: string,
): Promise<LocalPhotoOutcome> {
  const [outcome] = await localPhotos(ctx, [
    { personKey: `wikidata:${personQid}`, personQid, photoFile },
  ]);
  return (
    outcome ?? {
      personKey: `wikidata:${personQid}`,
      photo: null,
      rejected: 'fetch_failed',
      reused: false,
    }
  );
}

/** The `photos` check's detail: stored, reused and none, then each reject reason with its count. */
export function localPhotosDetail(outcomes: readonly LocalPhotoOutcome[]): string {
  const counts = { stored: 0, reused: 0, none: 0 };
  const reasons = new Map<string, number>();
  for (const outcome of outcomes) {
    if (outcome.photo === null) {
      counts.none += 1;
    } else if (outcome.reused) {
      counts.reused += 1;
    } else {
      counts.stored += 1;
    }
    if (outcome.rejected !== null) {
      reasons.set(outcome.rejected, (reasons.get(outcome.rejected) ?? 0) + 1);
    }
  }
  const parts = Object.entries(counts).map(([name, n]) => `${name}=${String(n)}`);
  for (const [reason, n] of [...reasons].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    parts.push(`${reason}=${String(n)}`);
  }
  return parts.join(' ');
}

/** One `assets.ndjson.gz` row: a photo file the output's people use. */
export type LocalAssetRow = {
  path: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
  content_type: 'image/jpeg';
};

/** The stored photo files the people name, once each, in path order; a missing file is left out. */
export async function localAssetRows(
  ctx: RunContext,
  people: readonly BPerson[],
): Promise<LocalAssetRow[]> {
  const rows = new Map<string, LocalAssetRow>();
  for (const person of people) {
    const photo = person.photo ?? null;
    if (photo === null || !photo.asset.startsWith(ASSET_PREFIX)) {
      continue;
    }
    const sha256 = photo.asset.slice(ASSET_PREFIX.length, -'.jpg'.length);
    const key = bucketKeys.asset('photos', sha256, 'jpg');
    if (rows.has(key)) {
      continue;
    }
    const head = await ctx.bucket.head(key);
    if (head === null) {
      ctx.log.warn('local.asset_missing', { objectKey: key });
      continue;
    }
    rows.set(key, {
      path: key,
      sha256,
      bytes: head.size,
      width: photo.width,
      height: photo.height,
      content_type: 'image/jpeg',
    });
  }
  return [...rows.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
