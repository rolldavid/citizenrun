// The State Board of Elections' yearly candidate file (PIPE-adapter-nc): the newest
// Candidate_Listing_<year>.csv linked from the candidate-lists page, downloaded straight into
// raw/filings/ with conditional headers, so an unchanged file costs one 304 (D-083). The list
// holds candidates' contact data (D-084): it never goes through `fetcher.fetch`, whose `ok`
// bodies are kept under cache/raw/; only the page that links to it does.
import { load } from 'cheerio';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError } from '../../types.ts';
import type { AdapterContext, RawSnapshot } from '../../types.ts';

/** The page that links each year's candidate file. */
export const NC_LIST_PAGE = 'https://www.ncsbe.gov/results-data/candidate-lists';

const LIST_LINK = /Candidate_Listing_(\d{4})\.csv$/i;

/** The FilingFetchError of a refused or failed request. */
function fetchError(result: Exclude<FetchResult, { kind: 'ok' }>): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

/** The https URL of the newest year's file linked from the page, or null when it links none. */
export function newestListLink(html: string, pageUrl: string): string | null {
  const $ = load(html);
  const links: { year: number; url: string }[] = [];
  for (const element of $('a[href]').toArray()) {
    const href = $(element).attr('href');
    if (href === undefined) {
      continue;
    }
    let url: URL;
    try {
      url = new URL(href.trim(), pageUrl);
    } catch {
      continue;
    }
    const match = LIST_LINK.exec(url.pathname);
    // https only (crawl policy rule 9): an http link is never taken, nor upgraded here.
    if (match !== null && url.protocol === 'https:') {
      links.push({ year: Number(match[1]), url: url.href });
    }
  }
  let best: { year: number; url: string } | null = null;
  for (const link of links) {
    if (best === null || link.year > best.year) {
      best = link;
    }
  }
  return best?.url ?? null;
}

/** The adapter's fetch: the newest Candidate_Listing_<year>.csv linked from NC_LIST_PAGE, downloaded into raw/filings/ with conditional headers. */
export async function fetchNcList(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const page = await fetcher.fetch({ url: NC_LIST_PAGE, class: 'adapter', state: 'NC' });
  if (page.kind !== 'ok') {
    throw fetchError(page);
  }
  const html = await ctx.run.bucket.getBytes(page.cacheKey);
  if (html === null) {
    throw new FilingFetchError('fetch_failed', 'the list page is not in the cache');
  }
  const url = newestListLink(Buffer.from(html).toString('utf8'), page.finalUrl);
  if (url === null) {
    throw new FilingFetchError('fetch_failed', 'the list page links no candidate file');
  }
  // Validators are sent only for the file they came from: a new year's file is fetched whole.
  const previous = ctx.previous;
  const conditional =
    previous !== null && previous.url === url
      ? { etag: previous.etag, lastModified: previous.lastModified }
      : undefined;
  const bodyKey = rawSnapshotKey('NC', 'nc-sbe', ctx.run.now, 'csv');
  const result = await fetcher.download(
    {
      url,
      class: 'adapter',
      state: 'NC',
      purpose: 'snapshot:nc-sbe',
      ...(conditional === undefined ? {} : { conditional }),
    },
    bodyKey,
  );
  if (result.kind === 'not_modified') {
    return null;
  }
  if (result.kind !== 'ok') {
    throw fetchError(result);
  }
  return recordRawSnapshot(ctx.run.bucket, {
    bodyKey,
    url,
    fetchedAt: ctx.run.now.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
}
