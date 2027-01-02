// City and County of Honolulu Neighborhood Board 2027 candidate filing adapter
// (`hi-honolulu-2027`). Reads the Neighborhood Commission Office (NCO) official run page on
// `www.honolulu.gov` (City & County of Honolulu — never `hawaii.gov` and never `web5.hnl.info/nbe`
// or any candidate sign-up form), discovers any published 2027 official candidate list file on
// `honolulu.gov` / `www4.honolulu.gov`, strips all personal contact PII transiently in memory, and
// emits allow-listed filing rows across all 33 Honolulu Neighborhood Boards (closing February 19,
// 2027; voting through May 21, 2027).
import { load } from 'cheerio';
import { EMAIL, PHONE, STREET_ADDRESS, looksPersonal } from '@citizenrun/shared';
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
import { extractCandidatePdfText } from '../table/parse.ts';

export const HI_HONOLULU_2027_SOURCE_ID = 'hi-honolulu-2027';
export const HI_HONOLULU_2027_STATE = 'HI';
export const HI_HONOLULU_2027_ELECTION_DATE = '2027-05-21';
export const HI_HONOLULU_2027_CLOSES_ON = '2027-02-19';
export const HI_HONOLULU_2027_RUN_URL =
  'https://www.honolulu.gov/nco/neighborhood-board-elections/run/';

const MAX_BYTES = 10_000_000;

const ALLOWED_HONOLULU_HOSTS = new Set(['honolulu.gov', 'www.honolulu.gov', 'www4.honolulu.gov']);

const CANDIDATE_LIST_LINK_RE =
  /\b(?:official\s+candidate\s+list|candidate\s+list|list\s+of\s+candidates|certified\s+candidates|candidates?\s+running|2027\s+.*candidates?)\b/iu;

const EXCLUDED_LINK_RE =
  /(?:featured[-_ ]story|registration[-_ ]form|voter[-_ ]registration|sign[-_ ]?up|\/register\/?|how-voting-works|vacancies|testimony|newsletter|online[-_ ]?voting[-_ ]?report|results?\s*certified|election[-_ ]?results)/iu;

const PRIOR_CYCLE_YEAR_RE = /\b(?:200\d|201\d|202[0-6])\b/u;

const BOARD_HEADING_RE =
  /^(?:Neighborhood\s+Board|NB)\s*(?:No\.?|#)?\s*(\d{1,2})\b(?:\s*[-–—:]\s*(.+))?$/iu;

const SUBDISTRICT_RE =
  /^(?:Sub[- ]?district|Subdistrict|District)\s+([A-Z0-9-]+)\b(?:\s*[-–—:]\s*(.*))?$/iu;

const AT_LARGE_RE = /^(At[- ]Large)\b(?:\s*[-–—:]\s*(.*))?$/iu;

const NON_CANDIDATE_LINE_RE =
  /^(?:board|neighborhood\s+board|subdistrict|district|candidate(?:\s+name)?|name|seat|seats|office|status|vacancy|vacant|no\s+candidates?\s+filed|none\s+filed|uncontested|contested|page\s+\d+|official\s+candidate\s+list|city\s+and\s+county\s+of\s+honolulu|neighborhood\s+commission\s+office|key\s+dates|last\s+day|voting|registration|term\s+begins|run\s+for\s+your)\b/iu;

export type HonoluluBoardCandidate = {
  readonly boardNumber: number;
  readonly boardLabel: string;
  readonly subdistrict: string | null;
  readonly candidateName: string;
  readonly status: 'filed' | 'withdrawn';
};

export type HiHonolulu2027Snapshot = {
  readonly version: 1;
  readonly sourceUrl: string;
  readonly listUrl: string | null;
  readonly candidates: readonly HonoluluBoardCandidate[];
};

function cleanWords(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

function hasContactPii(value: string): boolean {
  return (
    EMAIL.test(value) || PHONE.test(value) || STREET_ADDRESS.test(value) || looksPersonal(value)
  );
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

function isPdfBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  );
}

function isAllowedHonoluluUrl(url: URL): boolean {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  const host = url.hostname.toLowerCase();
  if (host === 'web5.hnl.info' || host.endsWith('.hnl.info')) return false;
  return ALLOWED_HONOLULU_HOSTS.has(host);
}

/**
 * Discovers a published 2027 official candidate list link on the Honolulu NCO run page.
 * Strictly stays on `honolulu.gov` / `www4.honolulu.gov`, skips `web5.hnl.info`, skips candidate
 * registration forms, featured stories, and pre-2027 files, and returns null before a 2027
 * candidate list is published.
 */
export function discoverHonoluluCandidateListUrl(
  runHtml: string,
  baseUrl: string = HI_HONOLULU_2027_RUN_URL,
): string | null {
  const $ = load(runHtml);
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '' || href.startsWith('#') || /^(?:javascript|mailto|tel):/i.test(href)) {
      continue;
    }
    const text = cleanWords($(el).text());
    const combined = `${text} ${href}`;
    if (EXCLUDED_LINK_RE.test(combined)) continue;
    if (PRIOR_CYCLE_YEAR_RE.test(combined) && !/\b2027\b/u.test(combined)) continue;
    if (!CANDIDATE_LIST_LINK_RE.test(combined)) continue;

    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (!isAllowedHonoluluUrl(resolved)) continue;
    if (resolved.toString() === baseUrl) continue;
    return resolved.toString();
  }
  return null;
}

function sanitizeCandidateName(raw: string): {
  readonly name: string;
  readonly status: 'filed' | 'withdrawn';
} | null {
  let text = cleanWords(raw);
  if (text === '' || text.length < 3 || text.length > 90) return null;
  if (NON_CANDIDATE_LINE_RE.test(text)) return null;
  if (hasContactPii(text)) return null;

  let status: 'filed' | 'withdrawn' = 'filed';
  if (/\bwithdrawn\b/iu.test(text)) {
    status = 'withdrawn';
    text = cleanWords(text.replace(/\s*\(?\bwithdrawn\b\)?/giu, ''));
  }
  text = cleanWords(
    text
      .replace(/\s*\(?\b(?:incumbent|certified|qualified|filed|unopposed)\b\)?/giu, '')
      .replace(/^\*+\s*/u, '')
      .replace(/\s*\*+$/u, '')
      .replace(/^[•\-–—]\s*/u, ''),
  );
  if (text === '' || /\d|@|https?:\/\/|www\./iu.test(text)) return null;
  if (NON_CANDIDATE_LINE_RE.test(text)) return null;

  // Require at least two alphabetic name tokens (supports Hawaiian diacritics and okina).
  const tokens = text.split(/\s+/u).filter((tok) => /[\p{L}]/u.test(tok));
  if (tokens.length < 2 || tokens.length > 6) return null;
  if (hasContactPii(text)) return null;
  return { name: text, status };
}

function formatBoardLabel(boardNumber: number, suffix?: string | null): string {
  const cleanSuffix = suffix ? cleanWords(suffix.replace(/\([^)]*\)/gu, '')) : '';
  return cleanSuffix !== ''
    ? `Neighborhood Board No. ${String(boardNumber)} (${cleanSuffix})`
    : `Neighborhood Board No. ${String(boardNumber)}`;
}

/**
 * Parses candidate entries from plain text lines (e.g. extracted from an official Honolulu NCO
 * 2027 candidate list PDF). Strips all contact PII and rejects non-board headings.
 */
export function parseHonoluluCandidateLines(
  lines: readonly string[],
): readonly HonoluluBoardCandidate[] {
  const out: HonoluluBoardCandidate[] = [];
  const seen = new Set<string>();
  let currentBoard: { number: number; label: string } | null = null;
  let currentSubdistrict: string | null = null;

  const pushCandidate = (
    board: { number: number; label: string },
    subdistrict: string | null,
    rawName: string,
  ): void => {
    const clean = sanitizeCandidateName(rawName);
    if (clean === null) return;
    const dedupeKey = `${String(board.number)}|${(subdistrict ?? '').toLowerCase()}|${clean.name.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    out.push({
      boardNumber: board.number,
      boardLabel: board.label,
      subdistrict,
      candidateName: clean.name,
      status: clean.status,
    });
  };

  for (const rawLine of lines) {
    const line = cleanWords(rawLine);
    if (line === '') continue;

    // Tabular/pipe line: "Neighborhood Board No. 1 | Subdistrict A | Jane Sample"
    if (line.includes('|') || line.includes('\t')) {
      const cols = rawLine
        .split(/\t|\s*\|\s*/u)
        .map((c) => cleanWords(c))
        .filter((c) => c !== '');
      if (cols.length >= 2) {
        const boardMatch = BOARD_HEADING_RE.exec(cols[0] ?? '');
        if (boardMatch?.[1] !== undefined) {
          const num = Number(boardMatch[1]);
          if (num >= 1 && num <= 33) {
            currentBoard = { number: num, label: formatBoardLabel(num, boardMatch[2]) };
            currentSubdistrict = null;
            if (cols.length === 2) {
              pushCandidate(currentBoard, null, cols[1] ?? '');
            } else {
              const second = cols[1] ?? '';
              const subMatch = SUBDISTRICT_RE.exec(second);
              const atLargeMatch = AT_LARGE_RE.exec(second);
              const sub = subMatch?.[1]
                ? `Subdistrict ${subMatch[1]}`
                : atLargeMatch !== null
                  ? 'At-Large'
                  : second;
              pushCandidate(currentBoard, sub, cols[2] ?? '');
            }
            continue;
          }
        }
      }
    }

    const boardMatch = BOARD_HEADING_RE.exec(line);
    if (boardMatch?.[1] !== undefined) {
      const num = Number(boardMatch[1]);
      if (num >= 1 && num <= 33) {
        currentBoard = { number: num, label: formatBoardLabel(num, boardMatch[2]) };
        currentSubdistrict = null;
        continue;
      }
    }

    if (currentBoard === null) continue;

    const subMatch = SUBDISTRICT_RE.exec(line);
    if (subMatch?.[1] !== undefined) {
      currentSubdistrict = `Subdistrict ${subMatch[1]}`;
      if (subMatch[2] !== undefined && cleanWords(subMatch[2]) !== '') {
        for (const piece of subMatch[2].split(/;|,/u)) {
          pushCandidate(currentBoard, currentSubdistrict, piece);
        }
      }
      continue;
    }

    const atLargeMatch = AT_LARGE_RE.exec(line);
    if (atLargeMatch !== null) {
      currentSubdistrict = 'At-Large';
      if (atLargeMatch[2] !== undefined && cleanWords(atLargeMatch[2]) !== '') {
        for (const piece of atLargeMatch[2].split(/;|,/u)) {
          pushCandidate(currentBoard, currentSubdistrict, piece);
        }
      }
      continue;
    }

    pushCandidate(currentBoard, currentSubdistrict, line);
  }

  return out;
}

/**
 * Parses candidate entries from an official Honolulu NCO HTML page (tables or board headings +
 * list items). Returns an empty list on informational pages that do not list 2027 candidates yet.
 */
export function parseHonoluluCandidateHtml(html: string): readonly HonoluluBoardCandidate[] {
  const $ = load(html);
  $('script, style, noscript, nav, footer, header').remove();
  const lines: string[] = [];

  $('table tr').each((_i, tr) => {
    const cells = $(tr)
      .children('th, td')
      .map((_j, td) => cleanWords($(td).text()))
      .get()
      .filter((c) => c !== '');
    if (cells.length >= 2) {
      lines.push(cells.join(' | '));
    }
  });

  if (lines.length === 0) {
    $('h2, h3, h4, h5, p, li').each((_i, el) => {
      const text = cleanWords($(el).text());
      if (text !== '') lines.push(text);
    });
  }

  return parseHonoluluCandidateLines(lines);
}

function isSnapshotEnvelope(value: unknown): value is HiHonolulu2027Snapshot {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  return (
    obj['version'] === 1 &&
    typeof obj['sourceUrl'] === 'string' &&
    (obj['listUrl'] === null || typeof obj['listUrl'] === 'string') &&
    Array.isArray(obj['candidates'])
  );
}

/**
 * Pure synchronous parser for `hi-honolulu-2027` snapshots (accepts either the JSON
 * `{ version: 1, sourceUrl, listUrl, candidates }` envelope or direct HTML bytes).
 */
export function parseHiHonolulu2027(
  raw: Uint8Array,
  defaultSourceUrl: string = HI_HONOLULU_2027_RUN_URL,
): ParseResult {
  const text = new TextDecoder('utf-8').decode(raw);
  let candidates: readonly HonoluluBoardCandidate[];
  let sourceUrl = defaultSourceUrl;

  if (text.trimStart().startsWith('{')) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new FilingFormatError('invalid hi-honolulu-2027 snapshot JSON');
    }
    if (!isSnapshotEnvelope(parsedJson)) {
      throw new FilingFormatError('unexpected hi-honolulu-2027 snapshot envelope');
    }
    candidates = parsedJson.candidates;
    sourceUrl = parsedJson.listUrl ?? parsedJson.sourceUrl;
  } else {
    candidates = parseHonoluluCandidateHtml(text);
  }

  const rows: ParsedFiling[] = [];
  const seen = new Set<string>();
  const statusLabels = new Set<string>();

  for (const entry of candidates) {
    if (entry.boardNumber < 1 || entry.boardNumber > 33) continue;
    if (hasContactPii(entry.candidateName) || hasContactPii(entry.boardLabel)) continue;
    const officeText = `Neighborhood Board No. ${String(entry.boardNumber)}`;
    const key = filingKey({
      state: HI_HONOLULU_2027_STATE,
      source: HI_HONOLULU_2027_SOURCE_ID,
      electionDate: HI_HONOLULU_2027_ELECTION_DATE,
      officeText: entry.subdistrict ? `${officeText} — ${entry.subdistrict}` : officeText,
      rawName: entry.candidateName,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    const parts = nameParts(entry.candidateName, 'first_last');
    statusLabels.add(entry.status);
    const row: AllowedFilingRow = {
      name: entry.candidateName,
      first_name: parts.first_name,
      middle_name: parts.middle_name,
      last_name: parts.last_name,
      suffix: parts.suffix,
      office_text: officeText,
      district_text: entry.subdistrict,
      jurisdiction_text: 'Honolulu',
      party: null,
      status: entry.status,
      filed_on: null,
      election_date: HI_HONOLULU_2027_ELECTION_DATE,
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
    statusLabels: [...statusLabels],
  };
}

async function streamUrl(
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
      state: HI_HONOLULU_2027_STATE,
      purpose,
      maxBytes: MAX_BYTES,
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

async function fetchHiHonolulu2027(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const runPage = await streamUrl(
    fetcher,
    HI_HONOLULU_2027_RUN_URL,
    `snapshot:${HI_HONOLULU_2027_SOURCE_ID}:run`,
  );
  if (runPage === null) return null;

  const runHtml = new TextDecoder('utf-8').decode(runPage.bytes);
  const listUrl = discoverHonoluluCandidateListUrl(runHtml, runPage.finalUrl);

  let candidates: readonly HonoluluBoardCandidate[] = [];
  let effectiveListUrl: string | null = null;
  if (listUrl !== null) {
    try {
      const listRes = await streamUrl(
        fetcher,
        listUrl,
        `snapshot:${HI_HONOLULU_2027_SOURCE_ID}:list`,
      );
      if (listRes !== null) {
        effectiveListUrl = listRes.finalUrl;
        if (isPdfBytes(listRes.bytes)) {
          const pdfText = await extractCandidatePdfText(listRes.bytes);
          candidates = parseHonoluluCandidateLines(pdfText.split(/\r?\n/u));
        } else {
          candidates = parseHonoluluCandidateHtml(new TextDecoder('utf-8').decode(listRes.bytes));
        }
      }
    } catch {
      // Keep an empty watch snapshot if the linked file is temporarily unavailable.
    }
  } else {
    candidates = parseHonoluluCandidateHtml(runHtml);
  }

  const envelope: HiHonolulu2027Snapshot = {
    version: 1,
    sourceUrl: runPage.finalUrl,
    listUrl: effectiveListUrl,
    candidates,
  };
  return putRawSnapshot(ctx.run.bucket, {
    state: HI_HONOLULU_2027_STATE,
    source: HI_HONOLULU_2027_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body: new Uint8Array(Buffer.from(JSON.stringify(envelope), 'utf8')),
    url: effectiveListUrl ?? runPage.finalUrl,
    status: runPage.status,
  });
}

export function createHiHonolulu2027(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: HI_HONOLULU_2027_SOURCE_ID,
    state: HI_HONOLULU_2027_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchHiHonolulu2027(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: (raw) => parseHiHonolulu2027(raw),
  };
}

/** Registered City and County of Honolulu 2027 Neighborhood Board filing adapter. */
export const hiHonolulu2027: FilingAdapter = createHiHonolulu2027({ fetcher: null });
