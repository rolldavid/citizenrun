// The configured table adapter (PIPE-filings): a candidate list published as one HTML
// table, CSV file or XLSX workbook becomes an adapter from its reviewed configuration alone. It is
// class `single_file`. The list is downloaded straight into raw/filings/ (never through
// `fetcher.fetch`, whose bodies are kept under cache/raw/), because a list can hold candidates'
// contact columns (D-084); only a page that links to the list goes through the cache.
import { decodeHtml } from '../../../crawlers/text-decode.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { chooseListLink } from '../../../lib/reachability.ts';
import { assertHostAvailable, recordHostFailure } from '../../host-guard.ts';
import { FilingSidecarSchema, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError } from '../../types.ts';
import type { AdapterContext, FilingAdapter, RawSnapshot } from '../../types.ts';
import type { TableAdapterConfig } from './config.ts';
import { parseTable } from './parse.ts';

/** The list's address: the configured `url`, or the newest https link on `page` that `link_pattern` matches. */
async function listUrl(
  config: TableAdapterConfig,
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<string> {
  if (config.url !== undefined) {
    return config.url;
  }
  if (config.page === undefined || config.link_pattern === undefined) {
    throw new FilingFetchError('fetch_failed', 'the configuration names no list');
  }
  assertHostAvailable(ctx.run, config.page);
  const page = await fetcher.fetch({ url: config.page, class: 'adapter', state: config.state });
  if (page.kind !== 'ok') {
    throw page.kind === 'not_modified'
      ? new FilingFetchError('fetch_failed')
      : recordHostFailure(ctx.run, config.page, page);
  }
  const html = await ctx.run.bucket.getBytes(page.cacheKey);
  if (html === null) {
    throw new FilingFetchError('fetch_failed', 'the list page is not in the cache');
  }
  const link = chooseListLink(
    decodeHtml(html, page.contentType),
    page.finalUrl,
    config.link_pattern,
  );
  // https only (crawl policy rule 9): an http link is never taken, nor upgraded here.
  if (link === null || !link.startsWith('https://')) {
    throw new FilingFetchError('fetch_failed', 'the list page links no list');
  }
  return link;
}

/**
 * The adapter's fetch: the list downloaded into raw/filings/. A conditional source is sent the
 * last snapshot's validators; every source's body is compared by SHA-256 with the last snapshot of
 * the same address, and an equal body is not modified (null): the body is removed and an
 * `unchanged` sidecar records the fetch, as the archiver does (D-945).
 */
export async function fetchTable(
  config: TableAdapterConfig,
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const url = await listUrl(config, ctx, fetcher);
  const previous = ctx.previous !== null && ctx.previous.url === url ? ctx.previous : null;
  const conditional =
    config.conditional && previous !== null
      ? { etag: previous.etag, lastModified: previous.lastModified }
      : undefined;
  const now = ctx.run.now;
  const day = now.toISOString().slice(0, 10);
  const hhmmss = now.toISOString().slice(11, 19).replaceAll(':', '');
  const extension = config.format === 'free_list' ? 'txt' : config.format;
  const bodyKey = bucketKeys.rawFilings(config.state, day, config.source, hhmmss, extension);
  assertHostAvailable(ctx.run, url);
  const result = await fetcher.download(
    {
      url,
      class: 'adapter',
      state: config.state,
      purpose: `snapshot:${config.source}`,
      ...(conditional === undefined ? {} : { conditional }),
    },
    bodyKey,
  );
  if (result.kind === 'not_modified') {
    return null;
  }
  if (result.kind !== 'ok') {
    throw recordHostFailure(ctx.run, url, result);
  }
  const fetchedAt = now.toISOString();
  if (previous !== null && previous.sha256 === result.sha256) {
    await ctx.run.bucket.delete([bodyKey]);
    await ctx.run.bucket.putJson(
      bucketKeys.rawFilingsSidecar(config.state, day, config.source, hhmmss),
      {
        url,
        fetched_at: fetchedAt,
        status: result.status,
        etag: result.etag,
        last_modified: result.lastModified,
        sha256: result.sha256,
        bytes: result.bytes,
        unchanged: true as const,
      },
      FilingSidecarSchema,
    );
    return null;
  }
  return recordRawSnapshot(ctx.run.bucket, {
    bodyKey,
    url,
    fetchedAt,
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
}

/** The adapter a configuration describes; its fetch uses `deps.fetcher`, or the run's when null. */
export function makeTableAdapter(
  config: TableAdapterConfig,
  deps: { fetcher: Fetcher | null } = { fetcher: null },
): FilingAdapter {
  return {
    id: config.source,
    state: config.state,
    class: 'single_file',
    conditional: config.conditional,
    // A list of a unit below the state; `state:<ST>` is the state's own jurisdiction key (B-jurisdictions).
    coversLocalOffices:
      config.jurisdiction_key !== null && config.jurisdiction_key !== `state:${config.state}`,
    ...(config.opens_on === undefined ? {} : { opensOn: config.opens_on }),
    fetch: (ctx) => fetchTable(config, ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw, parse) => parseTable(config, raw, parse),
  };
}
