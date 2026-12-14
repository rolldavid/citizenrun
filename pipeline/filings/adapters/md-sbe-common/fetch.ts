// The fetch of one part of the State Board's list: its CSV file downloaded straight into
// raw/filings/ with conditional headers, so an unchanged file costs one 304 (D-083). The file holds
// candidates' contact data (D-084): it never goes through `fetcher.fetch`, whose `ok` bodies are
// kept under cache/raw/. The file's URL names its election, so a new election's file is a new URL,
// fetched whole.
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError } from '../../types.ts';
import type { AdapterContext, RawSnapshot } from '../../types.ts';
import { MD_STATE } from './layout.ts';
import type { MdList } from './layout.ts';

/** The FilingFetchError of a refused or failed request. */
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

/** A part's fetch: its CSV file into raw/filings/, with the previous validators of the same file; null when not modified. */
export async function fetchMdList(
  list: MdList,
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const previous = ctx.previous;
  const conditional =
    previous !== null && previous.url === list.csvUrl
      ? { etag: previous.etag, lastModified: previous.lastModified }
      : undefined;
  const bodyKey = rawSnapshotKey(MD_STATE, list.source, ctx.run.now, 'csv');
  const result = await fetcher.download(
    {
      url: list.csvUrl,
      class: 'adapter',
      state: MD_STATE,
      purpose: `snapshot:${list.source}`,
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
    url: list.csvUrl,
    fetchedAt: ctx.run.now.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
}
