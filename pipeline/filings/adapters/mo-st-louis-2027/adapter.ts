// City of St. Louis, Missouri 2027 Board of Election Commissioners candidate filing adapter
// (`mo-st-louis-2027`). Streams both St. Louis official PDF candidate lists in memory during
// `fetch` (March 2, 2027 municipal primary and April 6, 2027 school board general, storing only
// extracted UTF-8 JSON in `raw/filings/MO/` with zero raw PDFs left in cache) and parses both
// synchronously in `parse` via `parseStLouisPrimaryFilings` / `parseStLouisSchoolFilings`.
import { getDocumentProxy } from 'unpdf';
import type { Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, FilingAdapter, ParseResult, RawSnapshot } from '../../types.ts';
import {
  MO_STL_INDEX_URL,
  MO_STL_PRIMARY_PDF_URL,
  MO_STL_SCHOOL_PDF_URL,
  checkStLouisFilingUrlStaleness,
  discoverStLouisFilingPdfUrls,
  parseStLouisPrimaryFilings,
  parseStLouisSchoolFilings,
} from './parse.ts';
import type { StLouisPdfEntry } from './parse.ts';

export const MO_ST_LOUIS_2027_SOURCE_ID = 'mo-st-louis-2027';
export const MO_ST_LOUIS_2027_STATE = 'MO';

const MAX_STL_PDF_BYTES = 10_000_000;

export type MoStLouis2027Part = {
  readonly headerDate?: string | null;
  readonly sourceUrl?: string;
  readonly versionDate?: string | null;
  readonly staleWarning?: string | null;
  readonly entries: readonly StLouisPdfEntry[];
};

export type MoStLouis2027Envelope =
  | ({
      readonly kind: 'primary';
    } & MoStLouis2027Part)
  | ({
      readonly kind: 'school';
    } & MoStLouis2027Part)
  | {
      readonly kind: 'combined';
      readonly primary?: MoStLouis2027Part | null;
      readonly school?: MoStLouis2027Part | null;
    };

const OFFICE_HEADING_RE =
  /^(?:PRESIDENT\s+OF\s+THE\s+BOARD\s+OF\s+ALDER(?:MEN|PERSONS)|ALDER(?:PERSON|MAN|WOMAN)[\s,:-]+WARD\s+\d{1,2}.*|WARD\s+\d{1,2}\b.*|(?!\d).*(?:SCHOOLS?\s+BOARD|BOARD\s+OF\s+EDUCATION).*)$/iu;

const HEADER_OR_DATE_NOISE_RE =
  /^(?:printed|revised|updated|as\s+of|date|page|list\s+of\s+candidates|board\s+of\s+election|general\s+election|primary\s+election|municipal\s+(?:primary|general))\b/iu;

// Live St. Louis PDFs print: `IND\tNAME\t[drawn# (1-3 digits, first day only)]\tM/D/YYYY\tH:MM AM/PM`
// (also accepts legacy single-line `* Name M/D/YYYY` format).
const CANDIDATE_LINE_RE =
  /^(?:(\*)\s*)?(?:IND\s+)?([A-Za-z][A-Za-z'’"., -]{1,80}?)(?:\s+(\d{1,3}))?\s+(\d{1,2}\/\d{1,2}\/\d{2,4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp]\.?[Mm]\.?)?)?$/u;

const PERSONAL_DROP_LINES = 3;

function isOfficeHeadingLine(line: string): boolean {
  return !/^\d/u.test(line) && OFFICE_HEADING_RE.test(line);
}

/** Counts distinct contests in extracted St. Louis entries (each candidate repeats the office line). */
export function countDistinctStLouisContests(entries: readonly StLouisPdfEntry[]): number {
  return new Set(entries.map((e) => e.officeHeading.replace(/\s+/gu, ' ').trim().toUpperCase()))
    .size;
}

/**
 * Extracts structured `StLouisPdfEntry` rows from St. Louis Board of Election Commissioners PDF
 * text lines. Accepts optional `IND`, optional 1–3 digit drawn number (first day only), filing
 * date, and time; uses the next `*`-marked line as the ballot name; and explicitly drops the 3
 * lines below each candidate holding home address and phone number.
 */
export function extractStLouisPdfEntries(lines: readonly string[]): readonly StLouisPdfEntry[] {
  const normalized = lines.map((raw) => raw.replace(/\s+/gu, ' ').trim()).filter((l) => l !== '');
  const entries: StLouisPdfEntry[] = [];
  let currentHeading = '';

  for (let i = 0; i < normalized.length; i += 1) {
    const line = normalized[i] ?? '';
    if (isOfficeHeadingLine(line)) {
      currentHeading = line;
      continue;
    }
    if (currentHeading === '' || HEADER_OR_DATE_NOISE_RE.test(line)) continue;

    const match = CANDIDATE_LINE_RE.exec(line);
    if (match === null) continue;

    let candidateName = (match[2] ?? '').trim();
    const filedOn = match[4] ?? '';
    let hasStar = match[1] === '*';

    // The next line marked with a star (`*`) carries the official ballot name: use it.
    const nextLine = normalized[i + 1];
    if (
      nextLine !== undefined &&
      nextLine.startsWith('*') &&
      !CANDIDATE_LINE_RE.test(nextLine) &&
      !isOfficeHeadingLine(nextLine)
    ) {
      const ballotName = nextLine.replace(/^\*\s*/u, '').trim();
      if (ballotName !== '') {
        candidateName = ballotName;
        hasStar = true;
      }
      i += 1;
    }

    // Explicitly drop up to 3 lines below each candidate holding home address and phone number.
    let dropped = 0;
    while (dropped < PERSONAL_DROP_LINES && i + 1 < normalized.length) {
      const lookahead = normalized[i + 1] ?? '';
      if (isOfficeHeadingLine(lookahead) || CANDIDATE_LINE_RE.test(lookahead)) break;
      i += 1;
      dropped += 1;
    }

    entries.push({
      officeHeading: currentHeading,
      candidateName,
      filedOn,
      ...(hasStar ? { starMarkerChar: '*', starMarkerX: 53 } : {}),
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
    let buf: { readonly x: number; readonly str: string }[] = [];
    const flushRow = () => {
      if (buf.length === 0) return;
      buf.sort((a, b) => a.x - b.x);
      lines.push(buf.map((item) => item.str).join(' '));
      buf = [];
    };
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const y = Math.round(Number(item.transform[5] ?? 0));
      const x = Number(item.transform[4] ?? 0);
      if (currentY !== null && Math.abs(y - currentY) > 3) {
        flushRow();
      }
      currentY = y;
      if (item.str.trim() !== '') buf.push({ x, str: item.str });
    }
    flushRow();
  }
  return lines;
}

function isPart(value: unknown): value is MoStLouis2027Part {
  if (typeof value !== 'object' || value === null) return false;
  return Array.isArray((value as Record<string, unknown>)['entries']);
}

function isEnvelope(value: unknown): value is MoStLouis2027Envelope {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  if (obj['kind'] === 'primary' || obj['kind'] === 'school') {
    return isPart(obj);
  }
  if (obj['kind'] === 'combined') {
    const primaryOk =
      obj['primary'] === undefined || obj['primary'] === null || isPart(obj['primary']);
    const schoolOk = obj['school'] === undefined || obj['school'] === null || isPart(obj['school']);
    return primaryOk && schoolOk;
  }
  return false;
}

function partOpts(part: MoStLouis2027Part): {
  readonly headerDate?: string | null;
  readonly sourceUrl?: string;
} {
  return {
    ...(part.headerDate !== undefined ? { headerDate: part.headerDate } : {}),
    ...(part.sourceUrl !== undefined ? { sourceUrl: part.sourceUrl } : {}),
  };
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
  if (parsedJson.kind === 'primary') {
    return parseStLouisPrimaryFilings(parsedJson.entries, partOpts(parsedJson));
  }
  if (parsedJson.kind === 'school') {
    return parseStLouisSchoolFilings(parsedJson.entries, partOpts(parsedJson));
  }
  const primaryOut =
    parsedJson.primary !== undefined && parsedJson.primary !== null
      ? parseStLouisPrimaryFilings(parsedJson.primary.entries, partOpts(parsedJson.primary))
      : null;
  const schoolOut =
    parsedJson.school !== undefined && parsedJson.school !== null
      ? parseStLouisSchoolFilings(parsedJson.school.entries, partOpts(parsedJson.school))
      : null;
  if (primaryOut === null && schoolOut === null) {
    throw new FilingFormatError('mo-st-louis-2027 combined snapshot contains no filing lists');
  }
  return {
    rows: [...(primaryOut?.rows ?? []), ...(schoolOut?.rows ?? [])],
    errors: (primaryOut?.errors ?? 0) + (schoolOut?.errors ?? 0),
    partyLabels: [
      ...new Set([...(primaryOut?.partyLabels ?? []), ...(schoolOut?.partyLabels ?? [])]),
    ].sort(),
    statusLabels: [
      ...new Set([...(primaryOut?.statusLabels ?? []), ...(schoolOut?.statusLabels ?? [])]),
    ].sort(),
  };
}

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

async function streamPdfBytes(
  fetcher: Fetcher,
  url: string,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array; readonly status: number }
  | { readonly ok: false; readonly error: FilingFetchError }
> {
  const chunks: Uint8Array[] = [];
  const res = await fetcher.stream(
    {
      url,
      class: 'adapter',
      state: MO_ST_LOUIS_2027_STATE,
      purpose: `snapshot:${MO_ST_LOUIS_2027_SOURCE_ID}`,
      maxBytes: MAX_STL_PDF_BYTES,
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
  if (res.kind === 'not_modified') {
    return { ok: false, error: new FilingFetchError('fetch_failed') };
  }
  if (res.kind !== 'streamed') {
    return { ok: false, error: streamError(res) };
  }
  if (res.aborted || res.status !== 200) {
    return { ok: false, error: new FilingFetchError('fetch_failed') };
  }
  return { ok: true, bytes: new Uint8Array(Buffer.concat(chunks)), status: res.status };
}

export type ResolvedStLouisFilingUrl = {
  readonly url: string;
  readonly discoveredFromIndex: boolean;
  readonly versionDate: string | null;
  readonly staleWarning: string | null;
};

export type ResolvedStLouisFilingUrls = {
  readonly primary: ResolvedStLouisFilingUrl;
  readonly school: ResolvedStLouisFilingUrl;
};

async function fetchIndexHtml(
  fetcher: Fetcher,
  bucket: AdapterContext['run']['bucket'],
  url: string,
): Promise<{ readonly html: string; readonly finalUrl: string } | null> {
  const res = await fetcher.fetch({
    url,
    class: 'adapter',
    state: MO_ST_LOUIS_2027_STATE,
    purpose: `index:${MO_ST_LOUIS_2027_SOURCE_ID}`,
  });
  if (res.kind !== 'ok') return null;
  const cached = await bucket.getBytes(res.cacheKey);
  if (cached === null) return null;
  return {
    html: new TextDecoder('utf-8').decode(cached),
    finalUrl: res.finalUrl,
  };
}

/**
 * Inspects the St. Louis Election Board candidate list index page first to resolve the newest
 * primary and school candidate PDF links (matching base filename patterns without `Rev-YY-MM-DD`),
 * keeping the fixed URLs only as fallback and emitting warnings when a resolved filename date is
 * older than the filing close date (`2027-01-05`).
 */
export async function resolveStLouisFilingUrls(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<ResolvedStLouisFilingUrls> {
  const page = await fetchIndexHtml(fetcher, ctx.run.bucket, MO_STL_INDEX_URL);
  const discovered = page !== null ? discoverStLouisFilingPdfUrls(page.html, page.finalUrl) : null;

  const build = (
    kind: 'primary' | 'school',
    discoveredUrl: string | undefined,
    fallbackUrl: string,
  ): ResolvedStLouisFilingUrl => {
    const url = discoveredUrl ?? fallbackUrl;
    const discoveredFromIndex = discoveredUrl !== undefined;
    const staleness = checkStLouisFilingUrlStaleness(url, kind);
    if (staleness.stale) {
      ctx.run.log.warn('mo_st_louis_2027.stale_candidate_list', {
        sourceId: MO_ST_LOUIS_2027_SOURCE_ID,
        kind,
        versionDate: staleness.versionDate,
        filingCloseDate: staleness.filingCloseDate,
        discoveredFromIndex,
      });
    }
    return {
      url,
      discoveredFromIndex,
      versionDate: staleness.versionDate,
      staleWarning: staleness.warning,
    };
  };

  return {
    primary: build('primary', discovered?.primary?.url, MO_STL_PRIMARY_PDF_URL),
    school: build('school', discovered?.school?.url, MO_STL_SCHOOL_PDF_URL),
  };
}

/**
 * Streams both St. Louis 2027 candidate filing PDFs in memory (municipal primary + school board,
 * leaving zero raw PDFs in cache), resolving the newest revision links from the Election Board
 * index page before falling back to fixed URLs, extracts text-layer entries, and stores UTF-8 JSON.
 */
export async function fetchMoStLouis2027(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const resolved = await resolveStLouisFilingUrls(ctx, fetcher);

  const streamWithFallback = async (
    kind: 'primary' | 'school',
    target: ResolvedStLouisFilingUrl,
    fallbackUrl: string,
  ) => {
    const first = await streamPdfBytes(fetcher, target.url);
    if (first.ok || !target.discoveredFromIndex || target.url === fallbackUrl) {
      return { res: first, info: target };
    }
    const fallback = await streamPdfBytes(fetcher, fallbackUrl);
    if (!fallback.ok) {
      return { res: first, info: target };
    }
    const staleness = checkStLouisFilingUrlStaleness(fallbackUrl, kind);
    if (staleness.stale) {
      ctx.run.log.warn('mo_st_louis_2027.stale_candidate_list', {
        sourceId: MO_ST_LOUIS_2027_SOURCE_ID,
        kind,
        versionDate: staleness.versionDate,
        filingCloseDate: staleness.filingCloseDate,
        discoveredFromIndex: false,
      });
    }
    return {
      res: fallback,
      info: {
        url: fallbackUrl,
        discoveredFromIndex: false,
        versionDate: staleness.versionDate,
        staleWarning: staleness.warning,
      },
    };
  };

  const [primaryAttempt, schoolAttempt] = await Promise.all([
    streamWithFallback('primary', resolved.primary, MO_STL_PRIMARY_PDF_URL),
    streamWithFallback('school', resolved.school, MO_STL_SCHOOL_PDF_URL),
  ]);
  const primaryRes = primaryAttempt.res;
  const schoolRes = schoolAttempt.res;

  if (!primaryRes.ok && !schoolRes.ok) {
    throw primaryRes.error;
  }

  const primaryEntries = primaryRes.ok
    ? extractStLouisPdfEntries(await pdfBytesToLines(primaryRes.bytes))
    : null;
  const schoolEntries = schoolRes.ok
    ? extractStLouisPdfEntries(await pdfBytesToLines(schoolRes.bytes))
    : null;

  const envelope: MoStLouis2027Envelope = {
    kind: 'combined',
    ...(primaryEntries !== null
      ? {
          primary: {
            sourceUrl: primaryAttempt.info.url,
            versionDate: primaryAttempt.info.versionDate,
            ...(primaryAttempt.info.staleWarning !== null
              ? { staleWarning: primaryAttempt.info.staleWarning }
              : {}),
            entries: primaryEntries,
          },
        }
      : { primary: null }),
    ...(schoolEntries !== null
      ? {
          school: {
            sourceUrl: schoolAttempt.info.url,
            versionDate: schoolAttempt.info.versionDate,
            ...(schoolAttempt.info.staleWarning !== null
              ? { staleWarning: schoolAttempt.info.staleWarning }
              : {}),
            entries: schoolEntries,
          },
        }
      : { school: null }),
  };

  const body = new Uint8Array(Buffer.from(JSON.stringify(envelope), 'utf8'));
  const url = primaryRes.ok ? primaryAttempt.info.url : schoolAttempt.info.url;
  const status = primaryRes.ok ? primaryRes.status : schoolRes.ok ? schoolRes.status : 200;
  return putRawSnapshot(ctx.run.bucket, {
    state: MO_ST_LOUIS_2027_STATE,
    source: MO_ST_LOUIS_2027_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url,
    status,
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
