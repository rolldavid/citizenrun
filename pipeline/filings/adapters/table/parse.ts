// The parse of a configured table adapter: one HTML table, CSV file or XLSX workbook to allow-listed
// rows (PIPE-filings, D-084). The table is found by its header, compared heading by heading with the
// configuration's on every parse; a list whose header changed gives no row (every row an error).
// Only the cells of mapped columns are read, by the header's own names, never by a guessed position.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { decodeHtml, decodeText } from '../../../crawlers/text-decode.ts';
import { PdfUnreadable, extractPdfLines } from '../../../crawlers/text-pdf.ts';
import { XlsxFormatError } from '../../../lib/xlsx.ts';
import { readSheetsSync } from '../../../lib/xlsx-sync.ts';
import { filingKey } from '../../filing-key.ts';
import { joinNameColumns, nameParts } from '../../name-parts.ts';
import { filingParty } from '../../status-map.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext, ParseResult, ParsedFiling } from '../../types.ts';
import { TABLE_FIELDS, foldHeading } from './config.ts';
import type { TableAdapterConfig, TableField } from './config.ts';
import { districtLabelOf, resolveTableOffice } from './contest.ts';

/** How far down a workbook sheet its header row is looked for (a title row may come first). */
const XLSX_HEADER_ROWS = 20;

/** The data rows of the table whose header is the configuration's; or how many rows the body seemed to hold when none is. */
type Grid =
  | { readonly found: true; readonly rows: readonly (readonly (string | null)[])[] }
  | { readonly found: false; readonly rows: number };

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

/** True when the row's headings are the configuration's, in order. */
function isHeader(cells: readonly (string | null)[], header: readonly string[]): boolean {
  return (
    cells.length === header.length &&
    cells.every((cell, index) => foldHeading(clean(cell)) === header[index])
  );
}

/** The first `table` whose first row is the header; its other rows. */
function htmlGrid(raw: Uint8Array, header: readonly string[]): Grid {
  const $ = load(decodeHtml(raw, null));
  $('br').replaceWith(' ');
  const tables = $('table').toArray();
  for (const table of tables) {
    const rows = $(table)
      .find('tr')
      .toArray()
      .filter((tr) => $(tr).closest('table').get(0) === table)
      .map((tr) =>
        $(tr)
          .children('th,td')
          .toArray()
          .map((cell) => clean($(cell).text())),
      );
    const first = rows.findIndex((cells) => cells.length > 0);
    if (first !== -1 && isHeader(rows[first] ?? [], header)) {
      return { found: true, rows: rows.slice(first + 1) };
    }
  }
  return { found: false, rows: Math.max(1, $('tr').length - 1) };
}

/**
 * Known empty-export response returned by VoterFocus county CSV export endpoints when zero
 * candidates have filed yet for the election cycle (e.g. Citrus and Lee County 2028 lists).
 */
const VOTERFOCUS_EMPTY_EXPORT =
  /^<script\b[^>]*>\s*alert\(\s*['"]No records found to export!['"]\s*\)\s*;?\s*<\/script>\s*$/iu;

/** The CSV's records after its first, when its first is the header. */
function csvGrid(
  raw: Uint8Array,
  header: readonly string[],
): Grid | { readonly found: true; readonly rows: readonly []; readonly listedEmpty: true } {
  const text = decodeText(raw, null);
  if (VOTERFOCUS_EMPTY_EXPORT.test(text.trim())) {
    return { found: true, rows: [], listedEmpty: true };
  }
  if (text.trimStart().startsWith('<')) {
    return { found: false, rows: 1 };
  }
  let records: string[][];
  try {
    records = parseCsv(text, { bom: true, relax_column_count: true, skip_empty_lines: true });
  } catch {
    // The parser's message can quote a field of the list, so it is not passed on.
    return { found: false, rows: 1 };
  }
  const [first, ...data] = records;
  if (first === undefined || !isHeader(first, header)) {
    return { found: false, rows: Math.max(1, data.length) };
  }
  return { found: true, rows: data };
}

/** The first sheet with the header in its first rows; the rows below it. */
function xlsxGrid(raw: Uint8Array, header: readonly string[]): Grid {
  let sheets: ReturnType<typeof readSheetsSync>;
  try {
    sheets = readSheetsSync(raw);
  } catch (error) {
    if (error instanceof XlsxFormatError) {
      return { found: false, rows: 1 };
    }
    throw error;
  }
  for (const sheet of sheets) {
    const at = sheet.rows.slice(0, XLSX_HEADER_ROWS).findIndex((cells) => isHeader(cells, header));
    if (at !== -1) {
      return { found: true, rows: sheet.rows.slice(at + 1) };
    }
  }
  return { found: false, rows: Math.max(1, (sheets[0]?.rows.length ?? 1) - 1) };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isoOf(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The first day of Excel's serial dates (serial 1 is 1900-01-01 in its leap-year-1900 count). */
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/**
 * A date cell as `YYYY-MM-DD`: `YYYY-MM-DD` (a time after it allowed), `M/D/YYYY` (the US order;
 * a time after it allowed), or in a workbook a date serial; null for anything else.
 */
export function tableDate(value: string, format: TableAdapterConfig['format']): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u.exec(value);
  if (iso !== null) {
    return isoOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: .*)?$/u.exec(value);
  if (us !== null) {
    return isoOf(Number(us[3]), Number(us[1]), Number(us[2]));
  }
  if (format === 'xlsx' && /^\d{5}(?:\.\d+)?$/u.test(value)) {
    const date = new Date(EXCEL_EPOCH + Math.floor(Number(value)) * 86_400_000);
    return date.toISOString().slice(0, 10);
  }
  return null;
}

/** The election kind: the placed office's one kind of election on the date, else the configured kind. */
function electionKindOf(
  config: TableAdapterConfig,
  officeHint: string | null,
  date: string,
  parse: ParseContext,
): ElectionKind {
  if (officeHint !== null) {
    const kinds = new Set(
      parse.elections
        .filter((election) => election.officeSlug === officeHint && election.date === date)
        .map((election) => election.kind),
    );
    const [only] = kinds;
    if (kinds.size === 1 && only !== undefined) {
      return only;
    }
  }
  return config.election.kind;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The header's index of each mapped field. */
function columnIndexes(config: TableAdapterConfig): ReadonlyMap<TableField, number> {
  const folded = config.header.map(foldHeading);
  const indexes = new Map<TableField, number>();
  for (const field of TABLE_FIELDS) {
    const column = config.columns[field];
    if (column !== undefined) {
      indexes.set(field, folded.indexOf(foldHeading(column)));
    }
  }
  return indexes;
}

/** The configured status map keyed by the folded label. */
function statusMapOf(config: TableAdapterConfig): ReadonlyMap<string, CandidacyStatusFromFiling> {
  return new Map(
    Object.entries(config.status_map).map(([label, status]) => [foldHeading(label), status]),
  );
}

/** One candidate row parsed from a free-form candidate list. */
export interface FreeListEntry {
  readonly officeText: string;
  readonly voteFor: number | null;
  readonly candidateName: string;
  readonly party: string | null;
  readonly filedOn: string | null;
}

/** Contest summary parsed from a free-form candidate list. */
export interface FreeListContestSummary {
  readonly officeText: string;
  readonly voteFor: number | null;
  readonly candidateCount: number;
  readonly explicitNoCandidates: boolean;
}

/** Output of parsing a free-form candidate list (office header, optional "Vote for N", candidate lines). */
export interface FreeListParseOutput {
  readonly entries: readonly FreeListEntry[];
  readonly contests: readonly FreeListContestSummary[];
  readonly rejectedContactLines: number;
}

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

const VOTE_FOR_LINE_RE =
  /^\(?\s*(?:vote\s+for(?:\s+(?:not\s+more\s+than|up\s+to))?|elect(?:\s+not\s+more\s+than)?|choose(?:\s+up\s+to)?)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b[^)]*\)?$/iu;

const INLINE_VOTE_FOR_RE =
  /\s*[-–—:(]?\s*(?:vote\s+for(?:\s+(?:not\s+more\s+than|up\s+to))?|elect(?:\s+not\s+more\s+than)?)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b[^)]*\)?\s*$/iu;

const EXPLICIT_NO_CANDIDATE_RE =
  /^(?:no\s+candidates?(?:\s+filed)?|no\s+petitions?\s+filed|none\s+filed|no\s+filings?|write-?in\s+only|no\s+one\s+filed|no\s+valid\s+filings?)\.?$/iu;

/** Office title keywords that identify an office header line in a free-form candidate list. */
export const OFFICE_HEADER_KEYWORD_RE =
  /\b(?:mayor|vice\s+mayor|council(?:\s*members?|\s*persons?|\s*men|\s*man|\s*women|\s*woman)?|alder(?:men|man|persons?|women|woman)|commissioners?|county\s+commission|board\s+of\s+(?:county\s+)?(?:supervisors?|commissioners?|education|trustees?|directors?|aldermen|selectmen|assessors?|review)|supervisors?|trustees?|select(?:board|men|man|persons?)|school\s+(?:board|directors?|committee)|clerks?|treasurers?|assessors?|tax\s+collectors?|collector\s+of\s+taxes|auditors?|controllers?|comptrollers?|coroners?|recorders?|register\s+of\s+(?:deeds|wills)|prothonotary|sheriff|constables?|marshals?|surveyors?|judges?|justices?\s+of\s+the\s+peace|magistrates?|district\s+attorney|prosecuting\s+attorney|state'?s\s+attorney|county\s+attorney|city\s+attorney|public\s+administrator|moderator|township\s+board|village\s+president|borough\s+council|fire\s+(?:protection\s+)?district|water\s+district|park\s+district|library\s+(?:district|board|trustees?)|conservation\s+district|hospital\s+district|ambulance\s+district|drainage\s+district|sanitary\s+district)\b/iu;

const FREE_LIST_SKIP_LINE_RE =
  /^(?:page\s+\d+(?:\s+of\s+\d+)?|unofficial\s+candidate\s+list|official\s+candidate\s+list|candidate\s+(?:listing|filings?|list)|list\s+of\s+candidates|general\s+election|primary\s+election|municipal\s+election|consolidated\s+election|special\s+election|election\s+date\b.*|updated\b.*|as\s+of\b.*|term\s*:?\s*\d+\s*(?:year|yr)s?|\d+[- ]?(?:year|yr)\s+(?:unexpired\s+)?term|unexpired\s+term|full\s+term|for\s+(?:the\s+)?\d{4}\s+.*election|\*+\s*denotes?\s+incumbent|incumbent|challenger|[-=_*]{3,})$/iu;

const CONTACT_LINE_RE =
  /(?:\b[\w.+-]+@[\w-]+\.[\w.-]+\b|\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}|\bp\.?\s*o\.?\s+box\s+\d+|\b\d{1,6}\s+[a-z0-9.'-]+(?:\s+[a-z0-9.'-]+){0,4}\s+(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|ct|court|blvd|boulevard|way|pl|place|cir|circle|hwy|highway|pkwy|parkway|ter|terrace|trl|trail|loop|pass|pt|point)\b|\b[A-Za-z .'-]+,\s*(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\s+\d{5}(?:-\d{4})?\b)/iu;

const TRAILING_PARTY_RE =
  /\s*(?:\(([^)]{1,30})\)|[-–—]\s*(democrat(?:ic)?|republican|non-?partisan|independent|libertarian|green|conservative|working\s+families|dem|rep|np|ind|lib|[dr])\s*)$/iu;

const TRAILING_DATE_RE =
  /\s+(?:filed(?:\s+on)?:?\s*)?(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})\s*$/iu;

const VALID_NAME_SUFFIX = /^(?:jr|sr|ii|iii|iv|v)\.?$/iu;

function parseVoteForNumber(token: string): number | null {
  const lower = token.toLowerCase();
  if (/^\d+$/u.test(lower)) {
    const n = Number(lower);
    return Number.isInteger(n) && n >= 1 && n <= 50 ? n : null;
  }
  return NUMBER_WORDS[lower] ?? null;
}

function isPdfBytes(raw: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(raw.subarray(0, 16)).trimStart();
  return head.startsWith('%PDF-');
}

function stripContactFragment(line: string): {
  readonly text: string;
  readonly hadContact: boolean;
} {
  const trimmed = clean(line);
  if (!CONTACT_LINE_RE.test(trimmed)) {
    return { text: trimmed, hadContact: false };
  }
  // If contact data appears after a tab/comma/pipe/semicolon separator, keep only the leading candidate portion.
  const parts = trimmed.split(/\t|\s+\|\s+|\s+-\s+|\s*;\s*/u);
  const first = clean(parts[0]);
  if (first !== '' && !CONTACT_LINE_RE.test(first)) {
    return { text: first, hadContact: true };
  }
  return { text: '', hadContact: true };
}

function isPlausibleCandidateName(rawName: string): boolean {
  const text = clean(rawName);
  if (text.length < 3 || text.length > 100) return false;
  if (/\d/u.test(text)) return false;
  if (CONTACT_LINE_RE.test(text)) return false;
  if (OFFICE_HEADER_KEYWORD_RE.test(text)) return false;
  const words = text.split(/\s+/u).filter((w) => w !== '');
  if (words.length < 2 || words.length > 7) return false;
  // Reject names whose trailing word is a single letter (broken two-box first-name + middle-initial split).
  const last = words[words.length - 1] ?? '';
  if (/^[A-Za-z]\.?$/u.test(last) && !VALID_NAME_SUFFIX.test(last)) {
    return false;
  }
  return words.every((word) => /^[A-Za-z][A-Za-z.'"-]*$/u.test(word));
}

function isOfficeHeaderLine(line: string, officePatterns: readonly RegExp[]): boolean {
  const text = clean(line);
  if (text.length < 3 || text.length > 180) return false;
  if (FREE_LIST_SKIP_LINE_RE.test(text)) return false;
  if (VOTE_FOR_LINE_RE.test(text)) return false;
  if (EXPLICIT_NO_CANDIDATE_RE.test(text)) return false;
  if (CONTACT_LINE_RE.test(text)) return false;
  if (officePatterns.some((pattern) => pattern.test(foldHeading(text)))) return true;
  return OFFICE_HEADER_KEYWORD_RE.test(text);
}

/**
 * Pure: parses a free-form candidate list consisting of office header lines, optional `"Vote for N"`
 * lines, explicit no-candidate notices, and candidate name lines. Strips party tags, filing dates,
 * incumbent asterisks, and rejects or strips contact information.
 */
export function parseFreeListLines(
  lines: readonly string[],
  opts: { readonly officePatterns?: readonly RegExp[] } = {},
): FreeListParseOutput {
  const officePatterns = opts.officePatterns ?? [];
  const entries: FreeListEntry[] = [];
  const contests: {
    officeText: string;
    voteFor: number | null;
    candidateCount: number;
    explicitNoCandidates: boolean;
  }[] = [];
  let current: (typeof contests)[number] | null = null;
  let rejectedContactLines = 0;

  for (const rawLine of lines) {
    const line = clean(rawLine);
    if (line === '' || FREE_LIST_SKIP_LINE_RE.test(line)) {
      continue;
    }

    const voteForMatch = VOTE_FOR_LINE_RE.exec(line);
    if (voteForMatch?.[1] !== undefined) {
      const parsedVoteFor = parseVoteForNumber(voteForMatch[1]);
      if (current !== null && parsedVoteFor !== null) {
        current.voteFor = parsedVoteFor;
      }
      continue;
    }

    if (EXPLICIT_NO_CANDIDATE_RE.test(line)) {
      if (current !== null) {
        current.explicitNoCandidates = true;
      }
      continue;
    }

    if (isOfficeHeaderLine(line, officePatterns)) {
      let officeText = line.replace(/:$/u, '').trim();
      let inlineVoteFor: number | null = null;
      const inlineMatch = INLINE_VOTE_FOR_RE.exec(officeText);
      if (inlineMatch?.[1] !== undefined) {
        inlineVoteFor = parseVoteForNumber(inlineMatch[1]);
        officeText = clean(officeText.slice(0, inlineMatch.index))
          .replace(/[-–—:]+$/u, '')
          .trim();
      }
      current = {
        officeText,
        voteFor: inlineVoteFor,
        candidateCount: 0,
        explicitNoCandidates: false,
      };
      contests.push(current);
      continue;
    }

    if (current === null) {
      continue;
    }

    const stripped = stripContactFragment(line);
    if (stripped.hadContact) {
      rejectedContactLines += 1;
    }
    if (stripped.text === '') {
      continue;
    }

    let candidateLine = stripped.text
      .replace(/^(?:\d+[.)]\s+|[-•*▪]\s+)/u, '')
      .replace(/(?:,\s*|\s*[-–—]\s*|\s*\(\s*)(?:incumbent|inc\.?)(?:\s*\))?\s*$/iu, '')
      .replace(/\*+$/u, '')
      .trim();

    let filedOn: string | null = null;
    const dateMatch = TRAILING_DATE_RE.exec(candidateLine);
    if (dateMatch?.[1] !== undefined) {
      filedOn = tableDate(dateMatch[1], 'free_list');
      candidateLine = clean(candidateLine.slice(0, dateMatch.index));
    }

    let party: string | null = null;
    const partyMatch = TRAILING_PARTY_RE.exec(candidateLine);
    if (partyMatch !== null) {
      const token = clean(partyMatch[1] ?? partyMatch[2]);
      const normalizedParty = filingParty(token === '' ? null : token);
      if (normalizedParty !== null || /^(?:np|non-?partisan)$/iu.test(token)) {
        party = token;
        candidateLine = clean(candidateLine.slice(0, partyMatch.index));
      }
    }

    candidateLine = candidateLine.replace(/\*+$/u, '').trim();
    if (!isPlausibleCandidateName(candidateLine)) {
      continue;
    }

    current.candidateCount += 1;
    entries.push({
      officeText: current.officeText,
      voteFor: current.voteFor,
      candidateName: candidateLine,
      party,
      filedOn,
    });
  }

  return { entries, contests, rejectedContactLines };
}

/** Pure: splits plain or form-feed separated text into lines and parses it as a free-form candidate list. */
export function parseFreeListText(
  text: string,
  opts: { readonly officePatterns?: readonly RegExp[] } = {},
): FreeListParseOutput {
  return parseFreeListLines(text.split(/[\r\n\f]+/u), opts);
}

/** Extracts positioned text lines from a PDF candidate list; throws FilingFormatError if unreadable or scan-only. */
export async function extractCandidatePdfText(pdfBytes: Uint8Array): Promise<string> {
  let extracted: Awaited<ReturnType<typeof extractPdfLines>>;
  try {
    extracted = await extractPdfLines(pdfBytes);
  } catch (error) {
    if (error instanceof PdfUnreadable) {
      throw new FilingFormatError('the candidate list PDF cannot be read');
    }
    throw error;
  }
  const trimmed = extracted.text.trim();
  if (trimmed === '' || (!extracted.hasTextLayer && trimmed.length < 20)) {
    throw new FilingFormatError('the candidate list PDF has no readable text layer');
  }
  return extracted.text;
}

/** Splits extracted PDF text lines into a tabular grid when a line matches the configured header. */
function pdfTextGrid(raw: Uint8Array, header: readonly string[]): Grid {
  if (isPdfBytes(raw)) {
    return { found: false, rows: 1 };
  }
  const lines = decodeText(raw, null)
    .split(/[\r\n\f]+/u)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const splitLine = (line: string): string[] =>
    (line.includes('\t') ? line.split('\t') : line.split(/\s{2,}/u)).map((cell) => clean(cell));
  for (let i = 0; i < Math.min(lines.length, XLSX_HEADER_ROWS); i += 1) {
    const cells = splitLine(lines[i] ?? '');
    if (isHeader(cells, header)) {
      const rows = lines.slice(i + 1).map(splitLine);
      return { found: true, rows };
    }
  }
  return { found: false, rows: Math.max(1, lines.length - 1) };
}

/** Extracts block-level text lines from HTML for free-form list parsing. */
function htmlTextLines(html: string): string[] {
  const $ = load(html);
  $('script, style, nav, header, footer, aside, noscript').remove();
  $('br').replaceWith('\n');
  $('p, div, li, tr, h1, h2, h3, h4, h5, h6, dt, dd').each((_, el) => {
    $(el).append('\n');
  });
  return $.text()
    .split(/\r?\n/u)
    .map((line) => clean(line))
    .filter((line) => line !== '');
}

/** Pure: parses a configured free-form list (plain text, extracted PDF text, or HTML) into ParseResult. */
function parseConfiguredFreeList(
  config: TableAdapterConfig,
  raw: Uint8Array,
  parse: ParseContext,
): ParseResult {
  if (isPdfBytes(raw) || config.presence_status === null || config.election.from !== 'fixed') {
    return { rows: [], errors: 1, partyLabels: [], statusLabels: [] };
  }
  const rawText = decodeText(raw, null);
  const lines = rawText.trimStart().startsWith('<')
    ? htmlTextLines(rawText)
    : rawText.split(/[\r\n\f]+/u);
  const officePatterns = config.contest_rules.map((rule) => new RegExp(rule.office_text, 'u'));
  const parsed = parseFreeListLines(lines, { officePatterns });
  const sourceUrl = config.url ?? config.page ?? '';
  const electionDate = config.election.date;
  const status = config.presence_status;
  const partyLabels = new Set<string>();
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];
  let errors = 0;

  for (const entry of parsed.entries) {
    if (entry.party !== null && entry.party !== '') {
      partyLabels.add(entry.party);
    }
    const row: AllowedFilingRow = {
      name: entry.candidateName,
      ...nameParts(entry.candidateName, config.name_format),
      office_text: entry.officeText,
      district_text: districtLabelOf(config.contest_rules, entry.officeText),
      jurisdiction_text: null,
      party: filingParty(entry.party),
      filed_on: entry.filedOn,
      status,
      election_date: electionDate,
      source_url: sourceUrl,
    };
    const key = filingKey({
      state: config.state,
      source: config.source,
      electionDate,
      officeText: entry.officeText,
      rawName: entry.candidateName,
    });
    const plain = JSON.stringify(row);
    const before = seen.get(key);
    if (before !== undefined) {
      if (before !== plain) {
        errors += 1;
      }
      continue;
    }
    seen.set(key, plain);
    const officeHint = resolveTableOffice(config, row, parse);
    rows.push({
      row,
      electionKind: electionKindOf(config, officeHint, electionDate, parse),
      officeHint,
      facts: [],
    });
  }

  const explicitAllEmpty =
    rows.length === 0 &&
    parsed.contests.length > 0 &&
    parsed.contests.every((contest) => contest.explicitNoCandidates);

  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
    ...(explicitAllEmpty ? { listedEmpty: true } : {}),
  };
}

/** Async PDF helper: extracts the text layer from raw PDF bytes (if needed) and parses via `parseTable`. */
export async function parseTablePdf(
  config: TableAdapterConfig,
  raw: Uint8Array,
  parse: ParseContext,
): Promise<ParseResult> {
  const bytes = isPdfBytes(raw)
    ? new TextEncoder().encode(await extractCandidatePdfText(raw))
    : raw;
  return parseTable(config, bytes, parse);
}

/** Pure: the bytes of the list to allow-listed rows, by the configuration. */
export function parseTable(
  config: TableAdapterConfig,
  raw: Uint8Array,
  parse: ParseContext,
): ParseResult {
  if (config.format === 'free_list' || (config.format === 'pdf' && config.free_list)) {
    return parseConfiguredFreeList(config, raw, parse);
  }
  const header = config.header.map(foldHeading);
  const grid =
    config.format === 'html'
      ? htmlGrid(raw, header)
      : config.format === 'csv'
        ? csvGrid(raw, header)
        : config.format === 'pdf'
          ? pdfTextGrid(raw, header)
          : xlsxGrid(raw, header);
  if (!grid.found) {
    return { rows: [], errors: grid.rows, partyLabels: [], statusLabels: [] };
  }
  if ('listedEmpty' in grid && grid.listedEmpty) {
    return {
      rows: [],
      errors: 0,
      partyLabels: [],
      statusLabels: [],
      listedEmpty: true,
    };
  }
  const indexes = columnIndexes(config);
  const matrixIndexes = (config.office_matrix_columns ?? []).map((label) => ({
    label,
    index: header.indexOf(foldHeading(label)),
  }));
  const matrixMarkRe = /^(?:x|✓|✔|yes|y|1|•|●)$/iu;
  const statusMap = statusMapOf(config);
  const sourceUrl = config.url ?? config.page ?? '';
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];
  let errors = 0;
  for (const record of grid.rows) {
    // Only the mapped columns' cells (and optional office matrix columns) are read.
    const read = new Map<TableField, string>();
    for (const [field, index] of indexes) {
      read.set(field, clean(record[index]));
    }
    const matrixOffices = matrixIndexes
      .filter(({ index }) => index >= 0 && matrixMarkRe.test(clean(record[index])))
      .map(({ label }) => label);
    const value = (field: TableField): string => read.get(field) ?? '';
    if ([...read.values()].every((cell) => cell === '') && matrixOffices.length === 0) {
      continue;
    }
    // A header repeated inside the table.
    if ([...indexes].every(([, index]) => foldHeading(clean(record[index])) === header[index])) {
      continue;
    }
    const exactWidth = config.format !== 'xlsx';
    if (exactWidth ? record.length !== header.length : record.length > header.length) {
      errors += 1;
      continue;
    }
    const party = value('party');
    if (party !== '') {
      partyLabels.add(party);
    }
    let status: CandidacyStatusFromFiling | null = config.presence_status;
    if (indexes.has('status')) {
      const label = value('status');
      if (label !== '') {
        statusLabels.add(label);
        // A label the map lacks is never defaulted: the row is an error and the fixture test notices it.
        status = statusMap.get(foldHeading(label)) ?? null;
      }
    }
    const name = indexes.has('name')
      ? value('name')
      : (joinNameColumns({
          first: value('first_name'),
          middle: value('middle_name'),
          last: value('last_name'),
          suffix: value('suffix'),
        }) ?? '');
    const offices = matrixIndexes.length > 0 ? matrixOffices : [value('office')].filter(Boolean);
    const electionDate =
      config.election.from === 'fixed'
        ? config.election.date
        : tableDate(value('election_date'), config.format);
    if (name === '' || offices.length === 0 || status === null || electionDate === null) {
      errors += 1;
      continue;
    }
    const district = value('district');
    const jurisdiction = value('jurisdiction');
    const filedOn = value('filed_on');
    for (const office of offices) {
      const row: AllowedFilingRow = {
        name,
        ...nameParts(name, indexes.has('name') ? config.name_format : 'last_first'),
        office_text: office,
        district_text: indexes.has('district')
          ? district === ''
            ? null
            : district
          : districtLabelOf(config.contest_rules, office),
        jurisdiction_text: jurisdiction === '' ? null : jurisdiction,
        party: filingParty(party === '' ? null : party),
        filed_on: filedOn === '' ? null : tableDate(filedOn, config.format),
        status,
        election_date: electionDate,
        source_url: sourceUrl,
      };
      const key = filingKey({
        state: config.state,
        source: config.source,
        electionDate,
        officeText: office,
        rawName: name,
      });
      const plain = JSON.stringify(row);
      const before = seen.get(key);
      if (before !== undefined) {
        // The same filing listed twice is one row; two different rows under one key are an error.
        if (before !== plain) {
          errors += 1;
        }
        continue;
      }
      seen.set(key, plain);
      const officeHint = resolveTableOffice(config, row, parse);
      rows.push({
        row,
        electionKind: electionKindOf(config, officeHint, electionDate, parse),
        officeHint,
        facts: [],
      });
    }
  }
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
  };
}
