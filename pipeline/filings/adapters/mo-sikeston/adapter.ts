// Scott County, Missouri February 2, 2027 Publication Ballot adapter for the City of Sikeston
// municipal primary (Mayor and Councilman Ward 3). Streams the official PDF transiently in memory
// during `fetch`, stores only extracted UTF-8 text in `raw/filings/MO/`, and parses synchronously
// via `parseSikestonPrimaryBallotText`.
import type { Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, FilingAdapter, ParseResult, RawSnapshot } from '../../types.ts';
import { extractCandidatePdfText } from '../table/parse.ts';
import {
  MO_SIKESTON_BALLOT_URL,
  MO_SIKESTON_SOURCE_ID,
  MO_SIKESTON_STATE,
  parseSikestonPrimaryBallotText,
} from './parse.ts';

const MAX_BALLOT_PDF_BYTES = 10_000_000;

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

/** Pure synchronous parser for the extracted Sikeston publication ballot text layer. */
export function parseMoSikeston(raw: Uint8Array): ParseResult {
  if (Buffer.from(raw.subarray(0, 4)).toString('latin1') === '%PDF') {
    throw new FilingFormatError('pdf_needs_text_layer');
  }
  return parseSikestonPrimaryBallotText(new TextDecoder('utf-8').decode(raw));
}

/** Streams the Scott County February 2027 publication ballot PDF in memory and stores extracted text. */
async function fetchMoSikeston(ctx: AdapterContext, fetcher: Fetcher): Promise<RawSnapshot | null> {
  const chunks: Uint8Array[] = [];
  const res = await fetcher.stream(
    {
      url: MO_SIKESTON_BALLOT_URL,
      class: 'adapter',
      state: MO_SIKESTON_STATE,
      purpose: `snapshot:${MO_SIKESTON_SOURCE_ID}`,
      maxBytes: MAX_BALLOT_PDF_BYTES,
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
    state: MO_SIKESTON_STATE,
    source: MO_SIKESTON_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body: new Uint8Array(Buffer.from(extractedText, 'utf8')),
    url: MO_SIKESTON_BALLOT_URL,
    status: res.status,
  });
}

export function createMoSikeston(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: MO_SIKESTON_SOURCE_ID,
    state: MO_SIKESTON_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchMoSikeston(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw) => parseMoSikeston(raw),
  };
}

/** Registered Sikeston, Missouri February 2, 2027 municipal primary ballot adapter. */
export const moScottSikeston2027: FilingAdapter = createMoSikeston({ fetcher: null });
