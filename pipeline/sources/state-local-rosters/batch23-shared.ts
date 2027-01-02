// Shared transient-stream, PDF layout, name normalization, and zero-PII helpers for batch 23
// county bulk township, municipal, school-board, and county-official directory adapters.
// Raw source bytes containing personal contact columns are streamed transiently in memory so they
// are never persisted to storage, and all contact tokens are discarded at parse time.
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  failureOf,
  hasUnsafeComma,
  holderName,
  isTermEndBeyondReaderFloor,
  rowCarriesContact,
  words,
  withoutContact,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryReadAudit,
  DirectoryRow,
  FetchFailure,
  HolderName,
} from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem as VaPdfItem } from './va.ts';

export type PdfItem = VaPdfItem;
export type PdfLine = readonly PdfItem[];

const DEFAULT_MAX_BYTES = 8_000_000;

const REJECT_OFFICE_OR_PAGE =
  /\b(?:vacant|vacancy|open|unfilled|none|pending|tbd|unknown|former|retired|resigned|deceased|county\s+contract|appointed\s+by|appraisal|consultants?|associates?|agency|llc|inc\.?|corp\.?|company|services|department|office|bldg\.?|building|courthouse|municipality|township|village|city\s+hall|town\s+hall|school\s+district|board\s+of|contact|email|phone|fax|website|address|box|po\s+box|zip|dissolved|see\s+above|n\/a|sitemap|navigation|accessibility|login)\b/iu;

const REJECT_MONTH_OR_STREET =
  /\b(?:street|road|ave|avenue|blvd|drive|lane|hwy|highway|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|june|july|august|september|october|november|december)\b/iu;

const SUFFIX_CANON = new Map<string, string>([
  ['jr', 'Jr.'],
  ['jr.', 'Jr.'],
  ['sr', 'Sr.'],
  ['sr.', 'Sr.'],
  ['ii', 'II'],
  ['iii', 'III'],
  ['iv', 'IV'],
  ['v', 'V'],
]);

const LOWER_PARTICLES = new Set([
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'das',
  'dos',
  'el',
  'la',
  'las',
  'le',
  'los',
  'van',
  'von',
  'ter',
  'ten',
]);

/** Streams a remote document transiently in memory so raw contact columns are never stored. */
export async function streamTransient(
  ctx: RunContext,
  url: string,
  state: string,
  maxBytes: number = DEFAULT_MAX_BYTES,
  options: { readonly anonymousSession?: true } = {},
): Promise<
  { readonly kind: 'ok'; readonly bytes: Buffer; readonly finalUrl: string } | FetchFailure
> {
  const parts: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state,
      class: 'adapter',
      transientStream: true,
      maxBytes,
      ...(options.anonymousSession === true ? { anonymousSession: true as const } : {}),
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        parts.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.status !== 200 || result.aborted) return { kind: 'fetch_error', url };
  return { kind: 'ok', bytes: Buffer.concat(parts), finalUrl: result.finalUrl || url };
}

/** True when `bytes` begins with the `%PDF-` file header. */
export function isPdfBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

/** Removes bold-stroke duplicate items at identical rounded coordinates on a PDF page. */
function dedupPageItems(page: readonly PdfItem[]): PdfItem[] {
  const seen = new Set<string>();
  const out: PdfItem[] = [];
  for (const item of page) {
    const str = words(item.str);
    if (str === '') continue;
    const key = `${String(Math.round(item.x))}:${String(Math.round(item.y))}:${str}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...item, str });
  }
  return out;
}

/** Groups each PDF page's items into horizontal rows ordered top-to-bottom, left-to-right. */
export async function pdfPageLines(
  bytes: Uint8Array,
  yTolerance = 2,
): Promise<readonly (readonly PdfLine[])[]> {
  const pages = await pdfItems(bytes);
  return pages.map((rawPage) => {
    const items = dedupPageItems(rawPage).sort((a, b) => b.y - a.y || a.x - b.x);
    const rows: PdfItem[][] = [];
    for (const item of items) {
      const last = rows.at(-1);
      if (last?.[0] !== undefined && Math.abs(last[0].y - item.y) <= yTolerance) {
        last.push(item);
      } else {
        rows.push([item]);
      }
    }
    for (const row of rows) row.sort((a, b) => a.x - b.x);
    return rows;
  });
}

/**
 * Groups a 90-degree rotated landscape PDF page where raw `x` increases top-to-bottom across rows
 * and raw `y` increases left-to-right across columns.
 */
export async function pdfRotatedPageLines(
  bytes: Uint8Array,
  xTolerance = 2,
): Promise<readonly (readonly PdfLine[])[]> {
  const pages = await pdfItems(bytes);
  return pages.map((rawPage) => {
    const items = dedupPageItems(rawPage).sort((a, b) => a.x - b.x || a.y - b.y);
    const rows: PdfItem[][] = [];
    for (const item of items) {
      const last = rows.at(-1);
      if (last?.[0] !== undefined && Math.abs(last[0].x - item.x) <= xTolerance) {
        last.push(item);
      } else {
        rows.push([item]);
      }
    }
    for (const row of rows) row.sort((a, b) => a.y - b.y);
    return rows;
  });
}

/** Concatenates text items in a line whose `x` coordinate falls within `[minX, maxX]`. */
export function rangeX(line: PdfLine, minX: number, maxX: number): string {
  return words(
    line
      .filter((it) => it.x >= minX && it.x <= maxX)
      .map((it) => it.str)
      .join(' '),
  );
}

/** Concatenates text items in a rotated line whose `y` coordinate falls within `[minY, maxY]`. */
export function rangeY(line: PdfLine, minY: number, maxY: number): string {
  return words(
    line
      .filter((it) => it.y >= minY && it.y <= maxY)
      .map((it) => it.str)
      .join(' '),
  );
}

/** Converts an ALL-CAPS or mixed-case token into clean Title Case for names or place names. */
function titleWord(word: string, index: number): string {
  const clean = word.replace(/,$/u, '');
  const comma = word.endsWith(',') ? ',' : '';
  const lower = clean.toLowerCase();
  const suffix = SUFFIX_CANON.get(lower);
  if (suffix !== undefined && index > 0) return suffix + comma;
  if (index > 0 && LOWER_PARTICLES.has(lower)) return lower + comma;
  if (/^[A-Z]\.?$/u.test(clean)) return clean.toUpperCase() + comma;
  if (clean.includes('-')) {
    return (
      clean
        .split('-')
        .map((part, i) => titleWord(part, i === 0 ? index : 0))
        .join('-') + comma
    );
  }
  if (/^mc[a-z]{2,}/iu.test(clean)) {
    return 'Mc' + clean.charAt(2).toUpperCase() + clean.slice(3).toLowerCase() + comma;
  }
  if (/^(?:o|d|l)['’][a-z]/iu.test(clean)) {
    return (
      clean.charAt(0).toUpperCase() +
      "'" +
      clean.charAt(2).toUpperCase() +
      clean.slice(3).toLowerCase() +
      comma
    );
  }
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase() + comma;
}

/** Converts an ALL-CAPS string into clean Title Case; preserves mixed-case text as written. */
export function normalizeCase(raw: string): string {
  const text = words(raw);
  if (text === '') return '';
  if (/\p{Ll}/u.test(text)) return text;
  return text
    .split(' ')
    .map((tok, i) => titleWord(tok, i))
    .join(' ');
}

/** Normalizes a local unit name (e.g. `TOWN OF AVON`, `MILTON TWP`) to a clean Title Case label. */
export function normalizeUnitName(raw: string): string {
  let text = words(raw)
    .replace(/^(?:town|village|city|borough)\s+of\s+/iu, '')
    .replace(/\s+(?:township|twp\.?|village|city|town|borough|school\s+district|sd)$/iu, '')
    .replace(/[:.,]+$/u, '')
    .trim();
  if (text === '') return '';
  if (!/[a-z]/u.test(text)) {
    text = text
      .split(' ')
      .map((tok, i) => {
        if (/^(?:st\.?|mt\.?)$/iu.test(tok))
          return tok.charAt(0).toUpperCase() + tok.slice(1).toLowerCase();
        if (i > 0 && /^(?:of|and|the|in|on|at)$/iu.test(tok)) return tok.toLowerCase();
        return titleWord(tok, i);
      })
      .join(' ');
  }
  return text;
}

/**
 * Extracts a trailing inline party tag (`(R)`, `(D)`, `(I)`, `(Rep.)`, `(Dem.)`, `(Ind.)`,
 * `- Rep`, `- Dem`, `- Ind`) from a raw officer name string, normalized via `normalizeParty`.
 */
export function extractInlinePartyTag(raw: string): string | null {
  const text = words(raw);
  const paren =
    /\(\s*(R|D|I|L|Rep\.?|Dem\.?|Ind\.?|Lib\.?|Republican|Democratic|Democrat|Independent|Libertarian)\s*\)\s*$/iu.exec(
      text,
    );
  if (paren?.[1] !== undefined) {
    return normalizeParty(paren[1]);
  }
  const dash =
    /\s+-\s+(Rep\.?|Dem\.?|Ind\.?|Republican|Democratic|Democrat|Independent)\s*$/iu.exec(text);
  if (dash?.[1] !== undefined) {
    return normalizeParty(dash[1]);
  }
  return null;
}

/**
 * Parses a sitting officer's name AND captures any inline party tag (`(R)`/`(D)`/`(Rep)`/`(Dem)`/
 * `(Ind)`/`- Rep`), keeping `holder.full` clean while preserving the party label for party rows.
 */
export function extractHolderAndParty(raw: string): {
  readonly holder: HolderName;
  readonly party: string | null;
} | null {
  const holder = cleanHolder(raw);
  if (holder === null) return null;
  return { holder, party: extractInlinePartyTag(raw) };
}

/** Why `checkHolder` refused a raw name string. */
export type CleanHolderRejection =
  | 'status'
  | 'empty'
  | 'digit_or_email'
  | 'office_or_page'
  | 'month_or_street'
  | 'unparseable'
  | 'unsafe_comma'
  | 'missing_name_part';

/** Structured outcome of `checkHolder`, explaining why a candidate was refused. */
export type CleanHolderResult =
  | { readonly ok: true; readonly holder: HolderName }
  | { readonly ok: false; readonly reason: CleanHolderRejection; readonly normalized: string };

/**
 * Parses and validates a sitting officer's name with an explicit refusal reason so callers can
 * distinguish hard office/page/status refusals from month/street words that may be real names.
 */
export function checkHolder(raw: string): CleanHolderResult {
  if (
    /\b(?:resigned|vacant|deceased|retired|former|acting|interim|associate|pro\s+tem)\b/iu.test(raw)
  ) {
    return { ok: false, reason: 'status', normalized: '' };
  }
  let text = words(raw)
    .replace(/^\*+\s*/u, '')
    .replace(
      /^(?:hon\.?|honorable|dr\.?|mr\.?|mrs\.?|ms\.?|rev\.?|mayor|president|supervisor|trustee|clerk|treasurer)\s+/iu,
      '',
    )
    .replace(
      /\s*\((?:[RDI]|Rep\.?|Dem\.?|Ind\.?|Ch\.?|Chair(?:man|person)?|Vice\s+Chair|Deputy\s+Sup\.?|Appt\.?[^)]*|Appointed[^)]*|Elected[^)]*|\d{4}|\d{1,2}\/\d{4})\)\s*$/giu,
      '',
    )
    .replace(
      /,\s*(?:Ch\.?|Chair(?:man|person)?|Vice\s+Chair|Deputy\s+Sup\.?|Mayor|President|Supervisor|P\.?E\.?|Esq\.?|M\.?D\.?)\s*$/iu,
      '',
    )
    .replace(/\s+-\s+(?:Rep\.?|Dem\.?|Ind\.?)$/iu, '')
    .replace(/\s*[,;:]+$/u, '')
    .trim();
  if (text === '') return { ok: false, reason: 'empty', normalized: '' };
  if (/\d/u.test(text) || /@/u.test(text)) {
    return { ok: false, reason: 'digit_or_email', normalized: '' };
  }
  if (REJECT_OFFICE_OR_PAGE.test(text)) {
    return { ok: false, reason: 'office_or_page', normalized: '' };
  }
  text = normalizeCase(text);
  // Canonicalize trailing generational suffix spacing
  text = text.replace(/,\s*(Jr\.?|Sr\.?|II|III|IV|V)$/u, ', $1');
  if (REJECT_MONTH_OR_STREET.test(text)) {
    return { ok: false, reason: 'month_or_street', normalized: text };
  }
  const parsed = holderName(text);
  if (parsed === null) return { ok: false, reason: 'unparseable', normalized: text };
  if (hasUnsafeComma(text, parsed)) return { ok: false, reason: 'unsafe_comma', normalized: text };
  if (parsed.first === null || parsed.last === null) {
    return { ok: false, reason: 'missing_name_part', normalized: text };
  }
  return { ok: true, holder: parsed };
}

/**
 * Parses and validates a sitting officer's name, stripping honorifics, party tags, and inline role
 * notes, normalizing ALL-CAPS names, and rejecting vacancies, organizations, or contact tokens.
 */
export function cleanHolder(raw: string): HolderName | null {
  const checked = checkHolder(raw);
  return checked.ok ? checked.holder : null;
}

/**
 * Strict holder parser that falls back to `holderName` ONLY when `checkHolder` refused solely
 * because of a month/street word (e.g. April, June, Lane) or an internal comma format (e.g.
 * `Last, First` or a source-typo middle-initial comma). Refusals for status, office, organization,
 * contact, digit, email, or page words always stop and return `null`.
 */
export function cleanHolderWithNameFallback(raw: string): HolderName | null {
  const checked = checkHolder(raw);
  if (checked.ok) return checked.holder;
  if (checked.reason !== 'month_or_street' && checked.reason !== 'unsafe_comma') return null;
  const parsed = holderName(checked.normalized);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  if (checked.reason === 'month_or_street' && hasUnsafeComma(checked.normalized, parsed)) {
    return null;
  }
  return parsed;
}

/** Parses a US date (`M/D/YYYY`), month-year (`M/YYYY`), or 4-digit year (`YYYY`) into ISO form. */
export function parseTermDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = words(raw);
  const mdy = text.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u);
  if (mdy !== null) {
    const month = Number(mdy[1]);
    const day = Number(mdy[2]);
    const year = mdy[3];
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year !== undefined) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const my = text.match(/\b(\d{1,2})\/(20\d{2})\b/u);
  if (my !== null) {
    const month = Number(my[1]);
    const year = my[2];
    if (month >= 1 && month <= 12 && year !== undefined) {
      return `${year}-${String(month).padStart(2, '0')}`;
    }
  }
  const yr = text.match(/\b(20\d{2})\b/u);
  return yr?.[1] ?? null;
}

/**
 * True when `termEnd` is current or ended within the one-year reader floor relative to `today`
 * (`YYYY-MM-DD`). Stage 9 handles the 60-day past-term hold for recently ended terms.
 * When `requireTermEnd` is true (e.g. a directory file predating the last election), rows with no
 * printed term end are refused rather than assumed current.
 */
export function isTermActive(
  termEnd: string | null,
  today: string,
  requireTermEnd = false,
): boolean {
  if (termEnd === null) return !requireTermEnd;
  if (termEnd.length === 10 || termEnd.length === 7 || termEnd.length === 4) {
    return !isTermEndBeyondReaderFloor(termEnd, today);
  }
  return !requireTermEnd;
}

/** Normalizes a party label (`REP`, `DEM`, `R`, `D`, `NO PARTY`) into a canonical party name. */
export function normalizeParty(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = words(raw).toUpperCase().replace(/\.$/u, '');
  if (text === 'R' || text === 'REP' || text === 'REPUBLICAN') return 'Republican';
  if (text === 'D' || text === 'DEM' || text === 'DEMOCRAT' || text === 'DEMOCRATIC')
    return 'Democratic';
  if (text === 'I' || text === 'IND' || text === 'INDEPENDENT') return 'Independent';
  if (text === 'L' || text === 'LIB' || text === 'LIBERTARIAN') return 'Libertarian';
  if (text === 'C' || text === 'CON' || text === 'CONSERVATIVE') return 'Conservative';
  return null;
}

/** Deduplicates, scrubs contact data, and wraps parsed rows in a compliant `DirectoryRead`. */
export function finalizeDirectoryRead(
  directory: string,
  url: string,
  rows: readonly DirectoryRow[],
  documents: number,
  unread: readonly string[] = [],
  issues?: {
    readonly failed?: readonly string[];
    readonly refused?: readonly string[];
    readonly audit?: DirectoryReadAudit;
  },
): DirectoryRead {
  const seen = new Set<string>();
  const unique: DirectoryRow[] = [];
  for (const row of rows) {
    if (rowCarriesContact(row)) continue;
    // Preserve every explicit unlabeled vacancy line (e.g. multiple Vacant council seats on one board).
    if (row.vacant === true && row.holder === null && row.seat === null) {
      unique.push(row);
      continue;
    }
    const key = [
      row.unit.state,
      row.unit.county ?? '',
      row.unit.kind ?? '',
      row.unit.name.toLowerCase(),
      (row.officeTitle ?? '').toLowerCase(),
      (row.seat ?? '').toLowerCase(),
      (row.holder?.full ?? '').toLowerCase(),
      row.vacant === true ? 'vacant' : '',
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }
  const clean = cleanRows(unique);
  if (clean.rows.length === 0) return { kind: 'format', directory, url };
  const unreadLines = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused: [...(issues?.refused ?? [])],
    failed: [...(issues?.failed ?? [])],
    unreadLines,
    ...(issues?.audit !== undefined ? { audit: issues.audit } : {}),
  };
}
