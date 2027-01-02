// City of Springfield, Missouri April 6, 2027 charter municipal filing adapter
// (`mo-springfield-2027`). Discovers the latest April 2027 City Council candidate filing news
// item from Springfield's official home page, reuses `parseSpringfieldCouncilNewsHtml` from
// `pipeline/filings/watched.ts`, preserves Springfield's January 19 charter closing date, and
// strips all personal contact PII before emitting allow-listed rows.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { parseSpringfieldCouncilNewsHtml } from '../../watched.ts';

export const MO_SPRINGFIELD_2027_SOURCE_ID = 'mo-springfield-2027';
export const MO_SPRINGFIELD_2027_STATE = 'MO';
export const MO_SPRINGFIELD_2027_ELECTION_DATE = '2027-04-06';
export const MO_SPRINGFIELD_2027_HOME_URL = 'https://www.springfieldmo.gov/';

const MAX_HTML_BYTES = 5_000_000;

const SPRINGFIELD_FILING_LINK_RE =
  /\b(?:candidate|candidates|file|filed|filing|petitions?)\b.*\b(?:city\s+council|april\s+6,?\s*2027|2027\s+(?:city\s+council|municipal)\s+election)\b|\b(?:city\s+council|april\s+6,?\s*2027)\b.*\b(?:candidate|candidates|file|filed|filing|petitions?)\b/iu;

const DISTRICT_EXTRACT_RE = /\b(Zone\s+[1-4]|General\s+Seat\s+[A-D])\b/iu;

export type MoSpringfield2027Snapshot = {
  readonly version: 1;
  readonly sourceUrl: string;
  readonly html: string;
};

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

async function streamHtml(
  fetcher: Fetcher,
  url: string,
  purpose: string,
): Promise<{
  readonly bytes: Uint8Array;
  readonly finalUrl: string;
  readonly status: number;
} | null> {
  const chunks: Uint8Array[] = [];
  const res = await fetcher.stream(
    {
      url,
      class: 'adapter',
      state: MO_SPRINGFIELD_2027_STATE,
      purpose,
      maxBytes: MAX_HTML_BYTES,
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
  if (res.aborted || res.status !== 200) throw new FilingFetchError('fetch_failed');
  return {
    bytes: new Uint8Array(Buffer.concat(chunks)),
    finalUrl: res.finalUrl,
    status: res.status,
  };
}

/**
 * Finds the same-host news item URL on Springfield's official home page that reports candidate
 * filings for the April 6, 2027 City Council election, or null if none is posted yet.
 */
export function discoverSpringfieldFilingNewsUrl(
  homeHtml: string,
  baseUrl: string = MO_SPRINGFIELD_2027_HOME_URL,
): string | null {
  const $ = load(homeHtml);
  let baseHost: string;
  try {
    baseHost = new URL(baseUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }

  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '' || href.startsWith('#') || /^javascript:/i.test(href)) continue;
    const text = $(el).text().replace(/\s+/gu, ' ').trim();
    if (!SPRINGFIELD_FILING_LINK_RE.test(text) && !SPRINGFIELD_FILING_LINK_RE.test(href)) {
      continue;
    }
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') continue;
    const resolvedHost = resolved.hostname.toLowerCase().replace(/^www\./, '');
    if (resolvedHost !== baseHost) continue;
    return resolved.toString();
  }
  return null;
}

function isSnapshotEnvelope(value: unknown): value is MoSpringfield2027Snapshot {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  return (
    obj['version'] === 1 && typeof obj['sourceUrl'] === 'string' && typeof obj['html'] === 'string'
  );
}

/**
 * Pure synchronous parser for Springfield April 6, 2027 City Council candidate filing snapshots
 * (accepts either the JSON `{ version: 1, sourceUrl, html }` envelope or direct HTML bytes).
 */
export function parseMoSpringfield2027(
  raw: Uint8Array,
  defaultSourceUrl: string = MO_SPRINGFIELD_2027_HOME_URL,
): ParseResult {
  const text = new TextDecoder('utf-8').decode(raw);
  let html = text;
  let sourceUrl = defaultSourceUrl;

  if (text.trimStart().startsWith('{')) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new FilingFormatError('invalid mo-springfield-2027 snapshot JSON');
    }
    if (!isSnapshotEnvelope(parsedJson)) {
      throw new FilingFormatError('unexpected mo-springfield-2027 snapshot envelope');
    }
    html = parsedJson.html;
    sourceUrl = parsedJson.sourceUrl;
  }

  const parsed = parseSpringfieldCouncilNewsHtml(html, sourceUrl);
  const rows: ParsedFiling[] = [];
  const seen = new Set<string>();

  for (const entry of parsed.candidates) {
    if (looksPersonal(entry.candidateName) || looksPersonal(entry.officeText)) continue;
    const key = filingKey({
      state: MO_SPRINGFIELD_2027_STATE,
      source: MO_SPRINGFIELD_2027_SOURCE_ID,
      electionDate: MO_SPRINGFIELD_2027_ELECTION_DATE,
      officeText: entry.officeText,
      rawName: entry.candidateName,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    const districtMatch = DISTRICT_EXTRACT_RE.exec(entry.officeText);
    const parts = nameParts(entry.candidateName, 'first_last');
    const row: AllowedFilingRow = {
      name: entry.candidateName,
      first_name: parts.first_name,
      middle_name: parts.middle_name,
      last_name: parts.last_name,
      suffix: parts.suffix,
      office_text: entry.officeText,
      district_text: districtMatch?.[1] ?? null,
      jurisdiction_text: 'Springfield',
      party: null,
      status: 'filed',
      filed_on: parsed.publishedDate,
      election_date: MO_SPRINGFIELD_2027_ELECTION_DATE,
      source_url: sourceUrl,
    };
    rows.push({
      row,
      officeHint: null,
      electionKind: 'general',
      facts: [],
    });
  }

  return {
    rows,
    errors: 0,
    partyLabels: [],
    statusLabels: rows.length > 0 ? ['filed'] : [],
  };
}

async function fetchMoSpringfield2027(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const home = await streamHtml(
    fetcher,
    MO_SPRINGFIELD_2027_HOME_URL,
    `snapshot:${MO_SPRINGFIELD_2027_SOURCE_ID}:home`,
  );
  if (home === null) return null;

  const homeHtml = new TextDecoder('utf-8').decode(home.bytes);
  const articleUrl = discoverSpringfieldFilingNewsUrl(homeHtml, home.finalUrl);

  let finalUrl = home.finalUrl;
  let finalHtml = homeHtml;
  if (articleUrl !== null && articleUrl !== home.finalUrl) {
    try {
      const article = await streamHtml(
        fetcher,
        articleUrl,
        `snapshot:${MO_SPRINGFIELD_2027_SOURCE_ID}:article`,
      );
      if (article !== null) {
        finalUrl = article.finalUrl;
        finalHtml = new TextDecoder('utf-8').decode(article.bytes);
      }
    } catch {
      // Keep the home page snapshot if the linked article is temporarily unavailable.
    }
  }

  const envelope: MoSpringfield2027Snapshot = {
    version: 1,
    sourceUrl: finalUrl,
    html: finalHtml,
  };
  return putRawSnapshot(ctx.run.bucket, {
    state: MO_SPRINGFIELD_2027_STATE,
    source: MO_SPRINGFIELD_2027_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body: new Uint8Array(Buffer.from(JSON.stringify(envelope), 'utf8')),
    url: finalUrl,
    status: home.status,
  });
}

export function createMoSpringfield2027(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: MO_SPRINGFIELD_2027_SOURCE_ID,
    state: MO_SPRINGFIELD_2027_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchMoSpringfield2027(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw) => parseMoSpringfield2027(raw),
  };
}

/** Registered City of Springfield, Missouri April 6, 2027 municipal filing adapter. */
export const moSpringfield2027: FilingAdapter = createMoSpringfield2027({ fetcher: null });
