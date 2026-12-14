// PIPE-money-topics step 4: the saved copies of committees' own pages behind each topic quote,
// under the private saved-page prefix of `savedPageKey` (INV-86). `captureCommitteePage` is the one
// writer of a saved copy behind a topic decision: the build when the named copy is missing, the
// monthly re-check, and the queue package's capture tool. Logs carry the entity key, the host and
// the result kind only: never a path, the page text, a quote or a private key.
import { createHash } from 'node:crypto';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { tightKey } from '../extract/grounding.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';

/** The sidecar of a saved copy: `{ url, fetched_at, sha256, content_type }` (12b section 1.4). */
export type SavedPageMeta = {
  url: string;
  fetched_at: string;
  sha256: string;
  content_type: string;
};

export const SavedPageMetaSchema = z.strictObject({
  url: z.url(),
  fetched_at: IsoInstantSchema,
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  content_type: z.string().min(1).max(200),
});

export type CaptureResult =
  | { kind: 'saved'; meta: SavedPageMeta; htmlKey: string; text: string }
  | { kind: 'refused' | 'deferred' | 'failed'; reason: string };

/** The longest purpose sentence printed for a queue package, in characters. */
export const PURPOSE_SENTENCE_MAX = 300;
const HAND_CAPTURE_TYPE = 'text/html';

/** A fetch result other than `ok` as a capture result; nothing is written for any of them. */
function notSaved(result: Exclude<FetchResult, { kind: 'ok' }>): CaptureResult {
  switch (result.kind) {
    case 'disallowed':
      switch (result.reason) {
        case 'daily_cap':
        case 'election_night':
        case 'election_night_pace':
        case 'retry_later':
        case 'host_cap':
          return { kind: 'deferred', reason: result.reason };
        case 'blocked_host':
        case 'not_https':
        case 'needs_browser':
        case 'local_only':
        case 'terms_unread':
          return { kind: 'refused', reason: result.reason };
      }
      return { kind: 'refused', reason: 'disallowed' };
    case 'challenge':
      return { kind: 'refused', reason: 'challenge' };
    case 'error':
      return { kind: 'failed', reason: result.reason };
    case 'not_modified':
      // No conditional request is sent, so a 304 is no answer.
      return { kind: 'failed', reason: 'not_modified' };
  }
}

const isHtml = (contentType: string | null): boolean =>
  (contentType ?? '').split(';')[0]?.trim().toLowerCase() === 'text/html';

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid';
  }
}

function pageText(bytes: Uint8Array, contentType: string): string {
  return extractHtmlText(decodeHtml(bytes, contentType));
}

/**
 * Saves one committee page at `savedPageKey(<entity key>, <sha256>, 'html')` with its
 * sidecar and returns its extracted text. Without `file` the page is fetched through PIPE-fetch as
 * `crawl` class; with `file` the bytes are the owner's hand capture (OI-local-fetches) and
 * `fetched_at` is the capture date at 00:00:00Z. A copy already saved under both keys is kept.
 */
export async function captureCommitteePage(
  ctx: RunContext,
  req:
    | { entityKey: string; url: string }
    | { entityKey: string; url: string; file: { bytes: Uint8Array; capturedOn: string } },
): Promise<CaptureResult> {
  const host = hostOf(req.url);
  const done = (result: CaptureResult): CaptureResult => {
    ctx.log.info('money.topic_capture', { entity: req.entityKey, host, result: result.kind });
    return result;
  };
  let bytes: Uint8Array;
  let contentType: string;
  let fetchedAt: string;
  if ('file' in req) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(req.file.capturedOn)) {
      return done({ kind: 'failed', reason: 'capture_date' });
    }
    bytes = req.file.bytes;
    contentType = HAND_CAPTURE_TYPE;
    fetchedAt = `${req.file.capturedOn}T00:00:00.000Z`;
  } else {
    const result = await ctx.fetcher.fetch({ url: req.url, class: 'crawl' });
    if (result.kind !== 'ok') {
      return done(notSaved(result));
    }
    if (!isHtml(result.contentType)) {
      return done({ kind: 'failed', reason: 'not_html' });
    }
    const body = await ctx.bucket.getBytes(result.cacheKey);
    if (body === null) {
      return done({ kind: 'failed', reason: 'body_missing' });
    }
    bytes = body;
    contentType = result.contentType ?? HAND_CAPTURE_TYPE;
    fetchedAt = ctx.now.toISOString();
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const htmlKey = bucketKeys.savedPageKey(req.entityKey, sha256, 'html');
  const jsonKey = bucketKeys.savedPageKey(req.entityKey, sha256, 'json');
  const meta: SavedPageMeta = {
    url: req.url,
    fetched_at: fetchedAt,
    sha256,
    content_type: contentType,
  };
  const [htmlHead, jsonHead] = await Promise.all([
    ctx.bucket.head(htmlKey),
    ctx.bucket.head(jsonKey),
  ]);
  let kept = meta;
  if (htmlHead === null || jsonHead === null) {
    await ctx.bucket.putBytes(htmlKey, bytes, contentType);
    await ctx.bucket.putJson(jsonKey, meta, SavedPageMetaSchema);
  } else {
    kept = (await ctx.bucket.getJson(jsonKey, SavedPageMetaSchema)) ?? meta;
  }
  return done({ kind: 'saved', meta: kept, htmlKey, text: pageText(bytes, contentType) });
}

/** A saved copy and its text; null when either object is missing or the bytes hash otherwise. */
export async function readSavedPage(
  ctx: RunContext,
  entityKey: string,
  sha256: string,
): Promise<{ meta: SavedPageMeta; text: string } | null> {
  const [bytes, meta] = await Promise.all([
    ctx.bucket.getBytes(bucketKeys.savedPageKey(entityKey, sha256, 'html')),
    ctx.bucket
      .getJson(bucketKeys.savedPageKey(entityKey, sha256, 'json'), SavedPageMetaSchema)
      .catch(() => null),
  ]);
  if (bytes === null || meta === null) {
    return null;
  }
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    return null;
  }
  return { meta, text: pageText(bytes, meta.content_type) };
}

/** True when the quote's tight key (PIPE-grounding rule 2) is in the page text's tight key. */
export function quoteGrounds(quote: string, text: string): boolean {
  const key = tightKey(quote);
  return key !== '' && tightKey(text).includes(key);
}

function cut(sentence: string): string {
  if (sentence.length <= PURPOSE_SENTENCE_MAX) {
    return sentence;
  }
  const space = sentence.lastIndexOf(' ', PURPOSE_SENTENCE_MAX);
  return (space > 0 ? sentence.slice(0, space) : sentence.slice(0, PURPOSE_SENTENCE_MAX)).trim();
}

/**
 * The first `max` sentences of a page's text, split after `.`, `!` or `?` followed by white
 * space, each trimmed and at most 300 characters (a longer one cut at the last space before 300).
 */
export function purposeSentences(text: string, max: number): string[] {
  return text
    .split(/(?<=[.!?])\s+/u)
    .map((sentence) => sentence.replace(/\s+/gu, ' ').trim())
    .filter((sentence) => sentence !== '')
    .slice(0, Math.max(0, max))
    .map(cut);
}
