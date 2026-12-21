// A local browser can finish an exact queued legal citation for a cloud
// reader. Use the direct response only for this reviewed collection of laws.
// A new jurisdiction needs its own origin, path and document identity checks.
import { createHash } from 'node:crypto';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { BrowserManifestRowSchema } from '../lib/fetch/browser-manifest.ts';
import type { BrowserManifestRow } from '../lib/fetch/types.ts';
import { UNTRUSTED_PAGE_MAX_BYTES } from '../lib/fetch/untrusted.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';

const chapter = /^https:\/\/www\.leg\.state\.nv\.us\/NRS\/NRS-([0-9]{3}[A-Z]?)\.html$/u;
function key(url: string) {
  return bucketKeys.citationPage(createHash('sha256').update(url).digest('hex'));
}

export async function indexCitationPages(bucket: DataBucket, rows: readonly BrowserManifestRow[]) {
  // Record the last attempt even if it failed. Do not copy redirect targets,
  // cookies, or form data to this lookup. The original manifest is unchanged.
  const last = new Map<string, BrowserManifestRow>();
  for (const row of rows)
    if (row.via === 'browser_local' && chapter.test(row.url)) last.set(row.url, row);
  for (const [url, row] of last) {
    const previous = await bucket.readIndexFile(key(url), BrowserManifestRowSchema);
    if (previous && Date.parse(previous.fetched_at) > Date.parse(row.fetched_at)) continue;
    await bucket.putJson(
      key(url),
      row.final_url === url
        ? row
        : { ...row, final_url: url, status: null, key: null, bytes: null, sha256: null },
      BrowserManifestRowSchema,
    );
  }
}

/** Use only after the normal reader explicitly returned browser-local.
 * Direct evidence lasts seven days at most. Never date it to a replay. */
export async function citationText(
  ctx: Pick<RunContext, 'now' | 'bucket'>,
  state: string | null,
  url: string,
  lastRead: string | null,
) {
  const id = state === 'NV' ? chapter.exec(url)?.[1] : null;
  if (!id) return null;
  const row = await ctx.bucket.readIndexFile(key(url), BrowserManifestRowSchema);
  if (
    !row ||
    row.url !== url ||
    row.final_url !== url ||
    row.via !== 'browser_local' ||
    row.capture !== null ||
    row.status !== 200 ||
    row.content_type !== 'text/html' ||
    !row.sha256 ||
    !row.bytes ||
    row.bytes > UNTRUSTED_PAGE_MAX_BYTES ||
    row.key !== bucketKeys.rawCache(row.sha256, 'html')
  )
    return null;
  const when = Date.parse(row.fetched_at);
  const age = ctx.now.getTime() - when;
  if (
    !Number.isFinite(age) ||
    age < 0 ||
    age >= 7 * 86400000 ||
    (lastRead !== null && !(when >= Date.parse(lastRead)))
  )
    return null;
  if ((await ctx.bucket.head(row.key))?.size !== row.bytes) return null;
  const bytes = await ctx.bucket.getBytes(row.key);
  if (
    !bytes ||
    bytes.length !== row.bytes ||
    createHash('sha256').update(bytes).digest('hex') !== row.sha256
  )
    return null;
  const html = new TextDecoder('utf-8').decode(bytes);
  if (html.includes('\uFFFD')) return null;
  const text = extractHtmlText(html);
  const section = id.replace(/^0+(?=\d)/u, '');
  if (!new RegExp('\\bCHAPTER\\s+' + section + '\\b', 'iu').test(text.slice(0, 4096))) return null;
  return { text, savedAt: row.fetched_at };
}
