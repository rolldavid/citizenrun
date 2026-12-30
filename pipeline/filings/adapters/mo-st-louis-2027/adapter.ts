// City of St. Louis, Missouri 2027 Board of Election Commissioners candidate filing adapter
// (`mo-st-louis-2027`). Extracts text-layer candidate entries from St. Louis's official PDF list
// during `fetch` (stored as UTF-8 text in `raw/filings/MO/`) and parses primary and school board
// entries synchronously in `parse` via `parseStLouisPrimaryFilings` / `parseStLouisSchoolFilings`.
import { getDocumentProxy } from 'unpdf';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, FilingAdapter, ParseResult, RawSnapshot } from '../../types.ts';
import {
  MO_STL_PRIMARY_PDF_URL,
  parseStLouisPrimaryFilings,
  parseStLouisSchoolFilings,
} from './parse.ts';
import type { StLouisPdfEntry } from './parse.ts';

export const MO_ST_LOUIS_2027_SOURCE_ID = 'mo-st-louis-2027';
export const MO_ST_LOUIS_2027_STATE = 'MO';

export type MoStLouis2027Envelope = {
  readonly kind: 'primary' | 'school';
  readonly headerDate?: string | null;
  readonly sourceUrl?: string;
  readonly entries: readonly StLouisPdfEntry[];
};

const OFFICE_HEADING_RE =
  /^(?:PRESIDENT\s+OF\s+THE\s+BOARD\s+OF\s+ALDERMEN|ALDERPERSON\s*,?\s*WARD\s+\d{1,2}.*|WARD\s+\d{1,2}.*|BOARD\s+OF\s+EDUCATION.*|SCHOOLS?\s+BOARD.*)$/iu;
const CANDIDATE_LINE_RE =
  /^(\*)?\s*([A-Za-z][A-Za-z'’., -]{2,80}?)\s+(\d{1,2}\/\d{1,2}\/\d{2,4})$/u;

/** Extracts structured `StLouisPdfEntry` rows from St. Louis Board of Election Commissioners PDF text lines. */
export function extractStLouisPdfEntries(lines: readonly string[]): readonly StLouisPdfEntry[] {
  const entries: StLouisPdfEntry[] = [];
  let currentHeading = '';
  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/gu, ' ').trim();
    if (line === '') continue;
    if (OFFICE_HEADING_RE.test(line)) {
      currentHeading = line;
      continue;
    }
    if (currentHeading === '') continue;
    const match = CANDIDATE_LINE_RE.exec(line);
    if (match === null) continue;
    entries.push({
      officeHeading: currentHeading,
      candidateName: (match[2] ?? '').trim(),
      filedOn: match[3] ?? '',
      ...(match[1] === '*' ? { starMarkerChar: '*', starMarkerX: 53 } : {}),
    });
  }
  return entries;
}

async function pdfBytesToLines(bytes: Uint8Array): Promise<readonly string[]> {
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const lines: string[] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    let currentY: number | null = null;
    let buf: string[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const y = Math.round(Number(item.transform[5] ?? 0));
      if (currentY !== null && Math.abs(y - currentY) > 3) {
        if (buf.length > 0) lines.push(buf.join(' '));
        buf = [];
      }
      currentY = y;
      if (item.str.trim() !== '') buf.push(item.str);
    }
    if (buf.length > 0) lines.push(buf.join(' '));
  }
  return lines;
}

function isEnvelope(value: unknown): value is MoStLouis2027Envelope {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  return (obj['kind'] === 'primary' || obj['kind'] === 'school') && Array.isArray(obj['entries']);
}

/** Pure synchronous parser for `mo-st-louis-2027` extracted text-layer JSON snapshots. */
export function parseMoStLouis2027(raw: Uint8Array): ParseResult {
  if (Buffer.from(raw.subarray(0, 4)).toString('latin1') === '%PDF') {
    throw new FilingFormatError('pdf_needs_text_layer');
  }
  const text = new TextDecoder('utf-8').decode(raw);
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    throw new FilingFormatError('mo-st-louis-2027 snapshot is not valid extracted JSON');
  }
  if (!isEnvelope(parsedJson)) {
    throw new FilingFormatError('mo-st-louis-2027 JSON snapshot has an invalid shape');
  }
  const opts = {
    ...(parsedJson.headerDate !== undefined ? { headerDate: parsedJson.headerDate } : {}),
    ...(parsedJson.sourceUrl !== undefined ? { sourceUrl: parsedJson.sourceUrl } : {}),
  };
  return parsedJson.kind === 'primary'
    ? parseStLouisPrimaryFilings(parsedJson.entries, opts)
    : parseStLouisSchoolFilings(parsedJson.entries, opts);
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

/** Fetches St. Louis's 2027 candidate filing PDF, extracts its text-layer entries, and stores UTF-8 JSON. */
export async function fetchMoStLouis2027(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const result = await fetcher.fetch({
    url: MO_STL_PRIMARY_PDF_URL,
    class: 'adapter',
    state: MO_ST_LOUIS_2027_STATE,
    purpose: `snapshot:${MO_ST_LOUIS_2027_SOURCE_ID}`,
  });
  if (result.kind === 'not_modified') return null;
  if (result.kind !== 'ok') throw fetchError(result);
  const rawBytes = await ctx.run.bucket.getBytes(result.cacheKey);
  if (rawBytes === null) throw new FilingFetchError('fetch_failed');
  const lines = await pdfBytesToLines(rawBytes);
  const envelope: MoStLouis2027Envelope = {
    kind: 'primary',
    sourceUrl: MO_STL_PRIMARY_PDF_URL,
    entries: extractStLouisPdfEntries(lines),
  };
  const body = new Uint8Array(Buffer.from(JSON.stringify(envelope), 'utf8'));
  return putRawSnapshot(ctx.run.bucket, {
    state: MO_ST_LOUIS_2027_STATE,
    source: MO_ST_LOUIS_2027_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: MO_STL_PRIMARY_PDF_URL,
    status: result.status,
  });
}

export function createMoStLouis2027(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: MO_ST_LOUIS_2027_SOURCE_ID,
    state: MO_ST_LOUIS_2027_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchMoStLouis2027(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw) => parseMoStLouis2027(raw),
  };
}

/** Registered City of St. Louis 2027 municipal & school candidate filing adapter. */
export const moStLouis2027: FilingAdapter = createMoStLouis2027({ fetcher: null });
