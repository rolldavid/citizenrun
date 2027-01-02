// Jackson County Board of Election Commissioners February 2, 2027 Special Primary Election Notice
// adapter for the City of Independence (Councilmember, District 1 unexpired term). Streams only
// the official notice PDF transiently in memory during `fetch`, stores extracted UTF-8 text in
// `raw/filings/MO/`, and parses synchronously via `parseIndependencePrimaryNoticeText`.
import type { Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, FilingAdapter, ParseResult, RawSnapshot } from '../../types.ts';
import { extractCandidatePdfText } from '../table/parse.ts';
import {
  MO_INDEPENDENCE_NOTICE_URL,
  MO_INDEPENDENCE_SOURCE_ID,
  MO_INDEPENDENCE_STATE,
  parseIndependencePrimaryNoticeText,
} from './parse.ts';

const MAX_NOTICE_PDF_BYTES = 10_000_000;

function streamError(
  result: Exclude<StreamResult, { kind: 'streamed' | 'not_modified' }>,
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

/** Pure synchronous parser for the extracted Independence special primary notice text layer. */
export function parseMoIndependence(raw: Uint8Array): ParseResult {
  if (Buffer.from(raw.subarray(0, 4)).toString('latin1') === '%PDF') {
    throw new FilingFormatError('pdf_needs_text_layer');
  }
  return parseIndependencePrimaryNoticeText(new TextDecoder('utf-8').decode(raw));
}

/** Streams the Jackson County February 2027 Independence notice PDF in memory and stores extracted text. */
async function fetchMoIndependence(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const chunks: Uint8Array[] = [];
  const res = await fetcher.stream(
    {
      url: MO_INDEPENDENCE_NOTICE_URL,
      class: 'adapter',
      state: MO_INDEPENDENCE_STATE,
      purpose: `snapshot:${MO_INDEPENDENCE_SOURCE_ID}`,
      maxBytes: MAX_NOTICE_PDF_BYTES,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind === 'not_modified') return null;
  if (res.kind !== 'streamed') throw streamError(res);
  if (res.aborted || res.status !== 200) {
    throw new FilingFetchError('fetch_failed');
  }
  const extractedText = await extractCandidatePdfText(new Uint8Array(Buffer.concat(chunks)));
  return putRawSnapshot(ctx.run.bucket, {
    state: MO_INDEPENDENCE_STATE,
    source: MO_INDEPENDENCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body: new Uint8Array(Buffer.from(extractedText, 'utf8')),
    url: MO_INDEPENDENCE_NOTICE_URL,
    status: res.status,
  });
}

export function createMoIndependence(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: MO_INDEPENDENCE_SOURCE_ID,
    state: MO_INDEPENDENCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchMoIndependence(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw) => parseMoIndependence(raw),
  };
}

/** Registered Independence, Missouri February 2, 2027 special primary election notice adapter. */
export const moJacksonIndependence2027: FilingAdapter = createMoIndependence({ fetcher: null });
