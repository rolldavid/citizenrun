// A local browser can finish an exact queued legal citation for a cloud
// reader. Use the direct response only for this reviewed collection of laws.
// A new jurisdiction needs its own origin, path and document identity checks.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { BrowserManifestRowSchema } from '../lib/fetch/browser-manifest.ts';
import type { BrowserManifestRow } from '../lib/fetch/types.ts';
import { UNTRUSTED_PAGE_MAX_BYTES } from '../lib/fetch/untrusted.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';

import { nevadaLegal } from './nevada-legal.ts';
function key(url: string) {
  return bucketKeys.citationPage(createHash('sha256').update(url).digest('hex'));
}

export async function indexCitationPages(bucket: DataBucket, rows: readonly BrowserManifestRow[]) {
  // Record the last attempt even if it failed. Do not copy redirect targets,
  // cookies, or form data to this lookup. The original manifest is unchanged.
  const last = new Map<string, BrowserManifestRow>();
  for (const row of rows)
    if (row.via === 'browser_local' && nevadaLegal(row.url)?.document === row.url)
      last.set(row.url, row);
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
  const target = state === 'NV' ? nevadaLegal(url) : null;
  if (!target) return null;
  const row = await ctx.bucket.readIndexFile(key(target.document), BrowserManifestRowSchema);
  if (
    !row ||
    row.url !== target.document ||
    row.final_url !== target.document ||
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
  if (!target.identifies(text.slice(0, 8192).replace(/\s+/gu, ' ').trim())) return null;
  if (target.section) {
    // A link to a numbered section must resolve on the captured chapter.
    // A table of contents link alone is insufficient.
    const $ = load(html, { sourceCodeLocationInfo: true });
    const anchors = $('a[name],a[id]').toArray();
    let start: number | null = null;
    let end = html.length;
    for (const a of anchors) {
      const id = $(a).attr('name') ?? $(a).attr('id');
      if (!id || !/^NRS[0-9]{1,3}[A-Z]?Sec[0-9]{3,6}$/u.test(id)) continue;
      const at = a.sourceCodeLocation?.startOffset;
      if (at == null) return null;
      if (id === target.section) {
        if (
          start !== null ||
          $(a).closest('[hidden],[aria-hidden=true],template,nav,aside,header,footer').length
        )
          return null;
        start = at;
      } else if (start !== null && end === html.length) end = at;
    }
    if (start === null) return null;
    return { text: extractHtmlText(html.slice(start, end)), savedAt: row.fetched_at };
  }
  return { text, savedAt: row.fetched_at };
}
