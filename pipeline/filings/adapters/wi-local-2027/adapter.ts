// Wisconsin 2027 municipal spring election candidate filing adapter (`wi-local-2027`).
// Streams both official clerk candidate filing PDFs in memory (Neenah Common Council candidate
// listing and Eau Claire City Council candidate tracker), extracts text-layer rows into a UTF-8
// JSON snapshot in `raw/filings/WI/` (leaving no raw PDFs in cache), and parses candidate filings
// and noncandidacy notices through `parse.ts`. Never reports `listedEmpty` without a verified
// clerk filing list.
import { getDocumentProxy } from 'unpdf';
import type { Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, FilingAdapter, ParseResult, RawSnapshot } from '../../types.ts';
import {
  EAU_CLAIRE_TRACKER_URL,
  NEENAH_ELECTION_INFO_URL,
  NEENAH_FILINGS_URL,
  applyNoncandidacyGuard,
  checkNeenahFilingUrlStaleness,
  discoverNeenahFilingsPdfUrl,
  parseEauClaireCandidateTracker,
  parseNeenahCandidateFilings,
} from './parse.ts';
import type {
  EauClaireTrackerRowInput,
  NeenahCandidateRowInput,
  NeenahRosterSeat,
} from './parse.ts';

export const WI_LOCAL_2027_SOURCE_ID = 'wi-local-2027';
export const WI_LOCAL_2027_STATE = 'WI';

const MAX_CLERK_PDF_BYTES = 10_000_000;

export type WiLocal2027Envelope =
  | {
      readonly kind: 'neenah';
      readonly sourceUrl?: string;
      readonly versionDate?: string | null;
      readonly staleWarning?: string | null;
      readonly rosterSeats?: readonly NeenahRosterSeat[];
      readonly entries: readonly NeenahCandidateRowInput[];
    }
  | {
      readonly kind: 'eau_claire';
      readonly sourceUrl?: string;
      readonly entries: readonly EauClaireTrackerRowInput[];
    }
  | {
      readonly kind: 'combined';
      readonly neenah?: {
        readonly sourceUrl?: string;
        readonly versionDate?: string | null;
        readonly staleWarning?: string | null;
        readonly rosterSeats?: readonly NeenahRosterSeat[];
        readonly entries: readonly NeenahCandidateRowInput[];
      } | null;
      readonly eauClaire?: {
        readonly sourceUrl?: string;
        readonly entries: readonly EauClaireTrackerRowInput[];
      } | null;
    };

const NEENAH_DISTRICT_HEADING_RE =
  /(?:^|\b)(?:District|Aldermanic\s+District)\s*(?:#|No\.?\s*)?([123])\b/iu;
const NEENAH_NONCANDIDACY_RE = /\bnon[-\s]?candidacy\b/iu;
const DATE_TOKEN_RE = /\b(\d{1,2}\/\d{1,2}\/\d{2,4})\b/gu;

/**
 * Extracts structured Neenah candidate declaration and noncandidacy rows from PDF text lines
 * published by the City of Neenah Clerk.
 */
export function extractNeenahPdfEntries(
  lines: readonly string[],
): readonly NeenahCandidateRowInput[] {
  const entries: NeenahCandidateRowInput[] = [];
  let currentDistrict: string | null = null;
  let inNoncandidacySection = false;
  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/gu, ' ').trim();
    if (line === '') continue;
    if (/^notifications?\s+of\s+non[-\s]?candidacy\b/iu.test(line)) {
      inNoncandidacySection = true;
      continue;
    }
    const distMatch = NEENAH_DISTRICT_HEADING_RE.exec(line);
    if (distMatch?.[1] !== undefined) {
      currentDistrict = distMatch[1];
      if (!DATE_TOKEN_RE.test(line)) {
        DATE_TOKEN_RE.lastIndex = 0;
        continue;
      }
      DATE_TOKEN_RE.lastIndex = 0;
    }
    const dates = [...line.matchAll(DATE_TOKEN_RE)].map((m) => m[1] ?? '');
    if (dates.length === 0) continue;
    const isNoncandidacy = inNoncandidacySection || NEENAH_NONCANDIDACY_RE.test(line);
    const cleanedLine = line
      .replace(NEENAH_DISTRICT_HEADING_RE, ' ')
      .replace(/\b(?:Notification\s+of\s+)?Non[-\s]?candidacy\b/giu, ' ')
      .replace(DATE_TOKEN_RE, ' ')
      .replace(
        /\b(?:Declared|Filed|Papers|Nomination|Incumbent|Alderperson|Common\s+Council)\b/giu,
        ' ',
      )
      .replace(/[|–—:-]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    const nameMatch = /^([A-Z][A-Za-z'’.-]+(?:\s+[A-Z][A-Za-z'’.-]+){1,3})(?:\s*\(I\))?$/u.exec(
      cleanedLine,
    );
    if (nameMatch?.[1] === undefined) continue;
    entries.push({
      district: isNoncandidacy && inNoncandidacySection ? null : currentDistrict,
      candidateName: nameMatch[1],
      kind: isNoncandidacy ? 'noncandidacy' : 'declared',
      filedOn: dates[0] ?? '',
      ...(dates[1] !== undefined ? { papersSubmittedOn: dates[1] } : {}),
    });
  }
  return entries;
}

const EAU_CLAIRE_DISTRICT_RE = /\bDistrict\s*([1-5]|At[- ]Large)\b/iu;
const EAU_CLAIRE_STATUS_RE = /\b(Approved|Pending)\b/iu;

/**
 * Extracts structured Eau Claire City Council tracker rows (incumbents, noncandidacy notices, and
 * approved/pending candidates) from PDF text lines published by the City of Eau Claire Clerk.
 */
export function extractEauClairePdfEntries(
  lines: readonly string[],
): readonly EauClaireTrackerRowInput[] {
  const entries: EauClaireTrackerRowInput[] = [];
  let currentDistrict: string | null = null;
  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/gu, ' ').trim();
    if (line === '') continue;
    const distMatch = EAU_CLAIRE_DISTRICT_RE.exec(line);
    if (distMatch?.[1] !== undefined) {
      currentDistrict = distMatch[1];
    }
    if (currentDistrict === null) continue;
    const dates = [...line.matchAll(DATE_TOKEN_RE)].map((m) => m[1] ?? '');
    if (/^Incumbent\s*:/iu.test(line)) {
      const namePart = line
        .replace(/^Incumbent\s*:\s*/iu, '')
        .replace(/\b(?:Notification\s+of\s+)?Non[-\s]?candidacy.*$/iu, '')
        .replace(DATE_TOKEN_RE, '')
        .replace(/[|–—-]+$/gu, '')
        .trim();
      if (namePart.split(/\s+/u).length >= 2) {
        entries.push({
          kind: 'incumbent',
          district: currentDistrict,
          incumbentName: namePart,
          noncandidacyDate: NEENAH_NONCANDIDACY_RE.test(line) ? (dates[0] ?? null) : null,
        });
      }
      continue;
    }
    const statusMatch = EAU_CLAIRE_STATUS_RE.exec(line);
    if (statusMatch?.[1] === undefined || dates.length === 0) continue;
    const status: 'Approved' | 'Pending' =
      statusMatch[1].toLowerCase() === 'approved' ? 'Approved' : 'Pending';
    const cleanedName = line
      .replace(EAU_CLAIRE_DISTRICT_RE, ' ')
      .replace(EAU_CLAIRE_STATUS_RE, ' ')
      .replace(DATE_TOKEN_RE, ' ')
      .replace(/[|–—:-]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    const nameMatch = /^([A-Z][A-Za-z'’.-]+(?:\s+[A-Z][A-Za-z'’.-]+){1,3})$/u.exec(cleanedName);
    if (nameMatch?.[1] === undefined) continue;
    entries.push({
      kind: 'candidate',
      district: currentDistrict,
      candidateName: nameMatch[1],
      status,
      filedOn: dates[0] ?? '',
      ...(dates[1] !== undefined ? { papersSubmittedOn: dates[1] } : {}),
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

function isEnvelope(value: unknown): value is WiLocal2027Envelope {
  if (typeof value !== 'object' || value === null || !('kind' in value)) return false;
  const kind = (value as { kind?: unknown }).kind;
  return kind === 'neenah' || kind === 'eau_claire' || kind === 'combined';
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
      state: WI_LOCAL_2027_STATE,
      purpose: `snapshot:${WI_LOCAL_2027_SOURCE_ID}`,
      maxBytes: MAX_CLERK_PDF_BYTES,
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

/**
 * Pure parser for `wi-local-2027` clerk filing JSON envelopes (Neenah, Eau Claire, or combined).
 * Rejects non-JSON / sitting-roster HTML with `FilingFormatError` so an unread clerk list is never
 * misreported as `listedEmpty`.
 */
export function parseWiLocal2027(raw: Uint8Array): ParseResult {
  if (Buffer.from(raw.subarray(0, 4)).toString('latin1') === '%PDF') {
    throw new FilingFormatError('pdf_needs_text_layer');
  }
  const text = new TextDecoder('utf-8').decode(raw);
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('{')) {
    throw new FilingFormatError(
      'wi-local-2027 snapshot is not a clerk candidate filing list (refusing to mark empty)',
    );
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    throw new FilingFormatError('wi-local-2027 snapshot is invalid JSON');
  }
  if (!isEnvelope(parsedJson)) {
    throw new FilingFormatError('wi-local-2027 JSON snapshot has an unrecognized kind');
  }
  if (parsedJson.kind === 'neenah') {
    const out = parseNeenahCandidateFilings(parsedJson.entries, {
      ...(parsedJson.rosterSeats !== undefined ? { rosterSeats: parsedJson.rosterSeats } : {}),
      ...(parsedJson.sourceUrl !== undefined ? { sourceUrl: parsedJson.sourceUrl } : {}),
    });
    return {
      rows: out.rows,
      errors: out.errors,
      partyLabels: out.partyLabels,
      statusLabels: out.statusLabels,
      ...(out.rows.length === 0 && out.noncandidacyNotices.length > 0
        ? { withheld: out.noncandidacyNotices.length }
        : {}),
    };
  }
  if (parsedJson.kind === 'eau_claire') {
    const out = parseEauClaireCandidateTracker(parsedJson.entries, parsedJson.sourceUrl);
    return {
      rows: out.rows,
      errors: out.errors,
      partyLabels: out.partyLabels,
      statusLabels: out.statusLabels,
      ...(out.rows.length === 0 && out.incumbents.length > 0
        ? { withheld: out.incumbents.length }
        : {}),
    };
  }

  const neenah =
    parsedJson.neenah !== undefined && parsedJson.neenah !== null
      ? parseNeenahCandidateFilings(parsedJson.neenah.entries, {
          ...(parsedJson.neenah.rosterSeats !== undefined
            ? { rosterSeats: parsedJson.neenah.rosterSeats }
            : {}),
          ...(parsedJson.neenah.sourceUrl !== undefined
            ? { sourceUrl: parsedJson.neenah.sourceUrl }
            : {}),
        })
      : null;
  const eauClaire =
    parsedJson.eauClaire !== undefined && parsedJson.eauClaire !== null
      ? parseEauClaireCandidateTracker(parsedJson.eauClaire.entries, parsedJson.eauClaire.sourceUrl)
      : null;

  if (neenah === null && eauClaire === null) {
    throw new FilingFormatError('wi-local-2027 combined snapshot contains no clerk filing lists');
  }

  const rows = [...(neenah?.rows ?? []), ...(eauClaire?.rows ?? [])];
  const errors = (neenah?.errors ?? 0) + (eauClaire?.errors ?? 0);
  const partyLabels = [
    ...new Set([...(neenah?.partyLabels ?? []), ...(eauClaire?.partyLabels ?? [])]),
  ].sort();
  const statusLabels = [
    ...new Set([...(neenah?.statusLabels ?? []), ...(eauClaire?.statusLabels ?? [])]),
  ].sort();
  const withheldCount =
    (neenah?.noncandidacyNotices.length ?? 0) + (eauClaire?.incumbents.length ?? 0);
  return {
    rows,
    errors,
    partyLabels,
    statusLabels,
    ...(rows.length === 0 && withheldCount > 0 ? { withheld: withheldCount } : {}),
  };
}

export type ResolvedNeenahFilingsUrl = {
  readonly url: string;
  readonly discoveredFromIndex: boolean;
  readonly versionDate: string | null;
  readonly staleWarning: string | null;
};

async function fetchIndexHtml(
  fetcher: Fetcher,
  bucket: AdapterContext['run']['bucket'],
  url: string,
): Promise<{ readonly html: string; readonly finalUrl: string } | null> {
  const res = await fetcher.fetch({
    url,
    class: 'adapter',
    state: WI_LOCAL_2027_STATE,
    purpose: `index:${WI_LOCAL_2027_SOURCE_ID}`,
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
 * Resolves the newest Neenah 2027 candidate-listing PDF link from the clerk's election-information
 * page first, falling back to `NEENAH_FILINGS_URL` only if the index page is unavailable or has
 * no matching link. Emits a warning if the filename date is older than the filing close date.
 */
export async function resolveNeenahFilingsUrl(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<ResolvedNeenahFilingsUrl> {
  const page = await fetchIndexHtml(fetcher, ctx.run.bucket, NEENAH_ELECTION_INFO_URL);
  const discovered = page !== null ? discoverNeenahFilingsPdfUrl(page.html, page.finalUrl) : null;
  const url = discovered?.url ?? NEENAH_FILINGS_URL;
  const discoveredFromIndex = discovered !== null;
  const staleness = checkNeenahFilingUrlStaleness(url);
  if (staleness.stale) {
    ctx.run.log.warn('wi_local_2027.stale_candidate_list', {
      sourceId: WI_LOCAL_2027_SOURCE_ID,
      city: 'neenah',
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
}

/**
 * Streams both Neenah and Eau Claire 2027 clerk candidate filing PDFs in memory (leaving zero raw
 * PDFs in cache), resolving Neenah's newest PDF link from the clerk election-information page
 * before falling back to the pinned URL, extracts text-layer rows, and stores a combined UTF-8
 * JSON snapshot. Fails closed (`FilingFetchError`) if neither clerk filing list could be read.
 */
export async function fetchWiLocal2027(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const neenahResolved = await resolveNeenahFilingsUrl(ctx, fetcher);

  let neenahUrl = neenahResolved.url;
  let neenahVersionDate = neenahResolved.versionDate;
  let neenahStaleWarning = neenahResolved.staleWarning;

  const [initialNeenahRes, eauClaireRes] = await Promise.all([
    streamPdfBytes(fetcher, neenahUrl),
    streamPdfBytes(fetcher, EAU_CLAIRE_TRACKER_URL),
  ]);
  let neenahRes = initialNeenahRes;

  if (!neenahRes.ok && neenahResolved.discoveredFromIndex && neenahUrl !== NEENAH_FILINGS_URL) {
    const fallbackRes = await streamPdfBytes(fetcher, NEENAH_FILINGS_URL);
    if (fallbackRes.ok) {
      neenahRes = fallbackRes;
      neenahUrl = NEENAH_FILINGS_URL;
      const fallbackStaleness = checkNeenahFilingUrlStaleness(neenahUrl);
      neenahVersionDate = fallbackStaleness.versionDate;
      neenahStaleWarning = fallbackStaleness.warning;
      if (fallbackStaleness.stale) {
        ctx.run.log.warn('wi_local_2027.stale_candidate_list', {
          sourceId: WI_LOCAL_2027_SOURCE_ID,
          city: 'neenah',
          versionDate: fallbackStaleness.versionDate,
          filingCloseDate: fallbackStaleness.filingCloseDate,
          discoveredFromIndex: false,
        });
      }
    }
  }

  if (!neenahRes.ok && !eauClaireRes.ok) {
    throw neenahRes.error;
  }

  const neenahEntries = neenahRes.ok
    ? extractNeenahPdfEntries(await pdfBytesToLines(neenahRes.bytes))
    : null;
  const eauClaireEntries = eauClaireRes.ok
    ? extractEauClairePdfEntries(await pdfBytesToLines(eauClaireRes.bytes))
    : null;

  const envelope: WiLocal2027Envelope = {
    kind: 'combined',
    ...(neenahEntries !== null
      ? {
          neenah: {
            sourceUrl: neenahUrl,
            versionDate: neenahVersionDate,
            ...(neenahStaleWarning !== null ? { staleWarning: neenahStaleWarning } : {}),
            entries: neenahEntries,
          },
        }
      : { neenah: null }),
    ...(eauClaireEntries !== null
      ? { eauClaire: { sourceUrl: EAU_CLAIRE_TRACKER_URL, entries: eauClaireEntries } }
      : { eauClaire: null }),
  };

  const body = new Uint8Array(Buffer.from(JSON.stringify(envelope), 'utf8'));
  const primaryUrl = neenahRes.ok ? neenahUrl : EAU_CLAIRE_TRACKER_URL;
  const status = neenahRes.ok ? neenahRes.status : eauClaireRes.ok ? eauClaireRes.status : 200;
  return putRawSnapshot(ctx.run.bucket, {
    state: WI_LOCAL_2027_STATE,
    source: WI_LOCAL_2027_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: primaryUrl,
    status,
  });
}

export function createWiLocal2027(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: WI_LOCAL_2027_SOURCE_ID,
    state: WI_LOCAL_2027_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchWiLocal2027(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw) => parseWiLocal2027(raw),
  };
}

/** Registered Wisconsin 2027 municipal spring election candidate filing adapter. */
export const wiLocal2027: FilingAdapter = createWiLocal2027({ fetcher: null });

export { applyNoncandidacyGuard };
