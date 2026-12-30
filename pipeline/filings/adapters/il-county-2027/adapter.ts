// Illinois 2027 county consolidated-election candidate filing adapter (`il-county-2027`).
// Downloads and parses Pike County's official Platinum VRMS HTML candidate listing into
// `raw/filings/IL/` through `parsePikePlatinumVrmsHtml`.
import { decodeHtml } from '../../../crawlers/text-decode.ts';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError } from '../../types.ts';
import type { AdapterContext, FilingAdapter, ParseResult, RawSnapshot } from '../../types.ts';
import { PIKE_VRMS_URL, parsePikePlatinumVrmsHtml } from './parse.ts';

export const IL_COUNTY_2027_SOURCE_ID = 'il-county-2027';
export const IL_COUNTY_2027_STATE = 'IL';

/** Pure parser for `il-county-2027` raw snapshots (Pike County Platinum VRMS HTML). */
export function parseIlCounty2027(raw: Uint8Array): ParseResult {
  const text = decodeHtml(raw, null);
  return parsePikePlatinumVrmsHtml(text);
}

function fetchError(
  result: Exclude<FetchResult, { kind: 'ok' | 'not_modified' }>,
): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
      return new FilingFetchError('fetch_failed');
  }
}

/** Downloads Pike County's official April 6, 2027 Platinum VRMS candidate HTML into raw/filings/IL/. */
export async function fetchIlCounty2027(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const previous =
    ctx.previous !== null && ctx.previous.url === PIKE_VRMS_URL ? ctx.previous : null;
  const bodyKey = rawSnapshotKey(
    IL_COUNTY_2027_STATE,
    IL_COUNTY_2027_SOURCE_ID,
    ctx.run.now,
    'html',
  );
  const result = await fetcher.download(
    {
      url: PIKE_VRMS_URL,
      class: 'adapter',
      state: IL_COUNTY_2027_STATE,
      purpose: `snapshot:${IL_COUNTY_2027_SOURCE_ID}`,
      ...(previous !== null
        ? { conditional: { etag: previous.etag, lastModified: previous.lastModified } }
        : {}),
    },
    bodyKey,
  );
  if (result.kind === 'not_modified') return null;
  if (result.kind !== 'ok') throw fetchError(result);
  if (previous !== null && result.sha256 === previous.sha256) {
    await ctx.run.bucket.delete([bodyKey]);
    return null;
  }
  return recordRawSnapshot(ctx.run.bucket, {
    bodyKey,
    url: PIKE_VRMS_URL,
    fetchedAt: ctx.run.now.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
}

export function createIlCounty2027(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: IL_COUNTY_2027_SOURCE_ID,
    state: IL_COUNTY_2027_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchIlCounty2027(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw) => parseIlCounty2027(raw),
  };
}

/** Registered Illinois 2027 Pike County consolidated-election candidate filing adapter. */
export const ilCounty2027: FilingAdapter = createIlCounty2027({ fetcher: null });
