// Shared deterministic CSV/JSON/HTML parsing, zero-PII scrubbing, elected-vs-preparer role
// guards, and budget metadata extraction helpers for state comptroller and auditor Annual
// Financial Report (AFR) local-government roster readers.
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  normalizeCase,
  streamTransient,
} from '../state-local-rosters/batch23-shared.ts';
import {
  cleanRows,
  countsOf,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  officialUrl,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type FetchFailure,
  type HolderName,
} from '../state-local-rosters/types.ts';
import {
  containsAnyPii,
  isPiiColumnHeader,
  normalizeAuditDate,
  stripInlinePii,
} from './officer-page-extract.ts';

/** Budget and compensation metadata extracted from a public AFR filing row (zero PII). */
export type AfrBudgetSummary = {
  readonly state: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly county: string | null;
  readonly entityCode: string | null;
  readonly fiscalYear: number | null;
  readonly totalRevenue: number | null;
  readonly totalExpenditure: number | null;
  readonly compensationTotal: number | null;
  readonly unitSite: string | null;
  readonly sourceUrl: string;
};

/** Parsed output from a single AFR document (CSV, JSON, or HTML). */
export type AfrParseOutput = {
  readonly rows: readonly DirectoryRow[];
  readonly budgets: readonly AfrBudgetSummary[];
  readonly unreadLines: readonly string[];
  readonly excludedStaffCount: number;
  readonly droppedContactCount: number;
};

const HONORIFIC_PREFIX_RE = /^(?:(?:Hon|Dr|Mr|Mrs|Ms|Miss|Rev|Prof)\.?\s+)+/iu;
const CREDENTIAL_SUFFIX_RE =
  /,?\s+(?:CPA|C\.?P\.?A\.?|Esq\.?|Ph\.?\s*D\.?|Ed\.?\s*D\.?|M\.?\s*D\.?|J\.?\s*D\.?|D\.?\s*O\.?|RN|R\.?N\.?|P\.?E\.?|MBA|M\.?B\.?A\.?|MPA|M\.?P\.?A\.?|CFP|CMA|CFE|CIA)$/iu;
const GEN_SUFFIX_RE = /^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu;

const NON_PERSON_DIRECTORY_RE =
  /\b(?:vacant|vacancy|unfilled|open\s+seat|to\s+be\s+(?:determined|filled|appointed)|tbd|tba|n\/a|none|unknown|pending|not\s+(?:applicable|available|listed|reported|provided)|see\s+(?:above|below|attached)|dissolved|inactive|merged|consolidated|cpa|certified\s+public\s+accountant|accounting|accountants?|auditors?\s+firm|audit\s+firm|law\s+(?:office|firm|group)|attorneys?\s+at\s+law|consultants?|consulting|associates?|partners?|partnership|advisors?|advisory|management\s+services|financial\s+services|municipal\s+services|solutions|llc|l\.l\.c\.|llp|l\.l\.p\.|pllc|inc\.?|corp\.?|corporation|company|co\.|ltd\.?|enterprise|department|office\s+of|board\s+of|committee\s+of|commission\s+of|city\s+hall|town\s+hall|village\s+hall|courthouse|fire\s+station|public\s+library|school\s+district|park\s+district|fire\s+(?:protection\s+)?district|water\s+district|drainage\s+district|sanitary\s+district|cemetery\s+district|township\s+of|village\s+of|city\s+of|county\s+of|state\s+of|municipal\s+building|general\s+fund|special\s+revenue|total\s+expenditures?|total\s+revenues?)\b/iu;

/**
 * Titles representing hired professionals, report preparers, appointed staff, or clerical contacts
 * that must NEVER be emitted as elected governing-board officers from state AFR rosters.
 */
export const EXCLUDED_PREPARER_STAFF_RE =
  /\b(?:preparer|report\s+preparer|afr\s+preparer|f-?65\s+preparer|aud\s+preparer|hinkle\s+preparer|primary\s+contact|fiscal\s+contact|audit\s+contact|report\s+contact|contact\s+person|cpa|certified\s+public\s+accountant|independent\s+(?:public\s+)?accountant|ipa|external\s+auditor|outside\s+auditor|audit\s+firm|accounting\s+firm|accountant|bookkeeper|payroll|accounts\s+payable|billing\s+clerk|utility\s+clerk|office\s+manager|office\s+clerk|administrative\s+assistant|executive\s+assistant|secretary\s+to\s+the\s+board|recording\s+secretary|board\s+secretary|clerical|receptionist|attorney|counsel|solicitor|legal\s+counsel|village\s+attorney|town\s+attorney|city\s+attorney|district\s+attorney\s+general|engineer|village\s+engineer|town\s+engineer|city\s+engineer|consultant|financial\s+advisor|municipal\s+advisor|city\s+manager|village\s+manager|town\s+manager|township\s+manager|county\s+manager|administrator|city\s+administrator|village\s+administrator|town\s+administrator|township\s+administrator|county\s+administrator|district\s+administrator|executive\s+director|managing\s+director|finance\s+director|director\s+of\s+finance|chief\s+financial\s+officer|cfo\b|deputy\s+(?:clerk|treasurer|supervisor|mayor|auditor|comptroller|fiscal\s+officer)|assistant\s+(?:clerk|treasurer|manager|administrator|superintendent|director)|interim\s+manager|superintendent\s+of\s+schools|school\s+superintendent|fire\s+chief|police\s+chief|library\s+director|park\s+director|public\s+works\s+director|zoning\s+officer|building\s+inspector|code\s+enforcement|foia\s+officer|tif\s+administrator|appointed\s+(?:clerk|treasurer|fiscal\s+officer|contact|official|preparer|auditor))\b/iu;

/**
 * True when `raw` is a placeholder, organization, accounting firm, municipal unit name, or
 * non-person directory phrase rather than an individual person's name.
 */
export function isNonPersonDirectoryPhrase(raw: string): boolean {
  const cleaned = words(raw);
  if (cleaned === '') return true;
  if (isExplicitVacancyText(cleaned)) return true;
  if (containsAnyPii(cleaned) || looksPersonal(cleaned)) return true;
  if (/\d/u.test(cleaned)) return true;
  if (NON_PERSON_DIRECTORY_RE.test(cleaned)) return true;
  if (/^(?:the|a|an)\s+/iu.test(cleaned)) return true;
  if (/[/@#$%^*_=+[\]{}<>\\|]/u.test(cleaned)) return true;
  return false;
}

/**
 * Deterministic RFC-4180 CSV parser supporting quoted fields, embedded commas/newlines,
 * escaped double quotes (`""`), CRLF/LF line endings, and leading UTF-8 BOM.
 */
export function parseCsvRows(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/u, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

/**
 * Parses a person name from an AFR roster cell (either `First Last` or `Last, First`),
 * stripping honorifics, credentials, and inline PII while rejecting non-person phrases.
 */
export function parseAfrHolderName(raw: string): {
  readonly holder: HolderName | null;
  readonly vacant: boolean;
  readonly piiStripped: boolean;
} {
  const trimmed = words(raw);
  if (trimmed === '') return { holder: null, vacant: false, piiStripped: false };
  if (isExplicitVacancyText(trimmed)) return { holder: null, vacant: true, piiStripped: false };

  const { cleaned: noPii, stripped } = stripInlinePii(trimmed);
  const piiStripped = stripped > 0;
  let candidate = words(noPii)
    .replace(HONORIFIC_PREFIX_RE, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .trim();

  for (let i = 0; i < 4 && CREDENTIAL_SUFFIX_RE.test(candidate); i += 1) {
    candidate = candidate.replace(CREDENTIAL_SUFFIX_RE, '').trim();
  }
  candidate = candidate.replace(/^[,;.\s-]+|[,;\s-]+$/gu, '').trim();

  if (candidate === '' || isNonPersonDirectoryPhrase(candidate)) {
    return { holder: null, vacant: false, piiStripped };
  }

  // Handle `Last, First [Middle]` while preserving `First Last, Jr.` generational suffixes.
  if (candidate.includes(',')) {
    const parts = candidate
      .split(',')
      .map((p) => words(p))
      .filter((p) => p !== '');
    if (parts.length === 2 && parts[0] && parts[1]) {
      if (GEN_SUFFIX_RE.test(parts[1])) {
        candidate = `${parts[0]}, ${parts[1]}`;
      } else {
        candidate = `${parts[1]} ${parts[0]}`;
      }
    } else if (
      parts.length === 3 &&
      parts[0] &&
      parts[1] &&
      parts[2] &&
      GEN_SUFFIX_RE.test(parts[2])
    ) {
      candidate = `${parts[1]} ${parts[0]}, ${parts[2]}`;
    } else {
      return { holder: null, vacant: false, piiStripped };
    }
  }

  if (candidate === candidate.toUpperCase() && /[A-Z]{2}/u.test(candidate)) {
    candidate = normalizeCase(candidate);
  }
  if (isNonPersonDirectoryPhrase(candidate)) {
    return { holder: null, vacant: false, piiStripped };
  }

  const parsed = holderName(candidate) ?? cleanHolder(candidate);
  if (
    parsed === null ||
    parsed.first === null ||
    parsed.last === null ||
    hasUnsafeComma(candidate, parsed) ||
    isNonPersonDirectoryPhrase(parsed.full)
  ) {
    return { holder: null, vacant: false, piiStripped };
  }
  return { holder: parsed, vacant: false, piiStripped };
}

/** Parses an AFR dollar amount (e.g. `$1,245,000.50`, `42000`, `(1250)`) into a finite number. */
export function parseAfrAmount(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = words(raw);
  if (trimmed === '' || /^(?:n\/a|none|-|—|--)$/iu.test(trimmed)) return null;
  const negative = /^\(.*\)$/u.test(trimmed);
  const cleaned = trimmed.replace(/[$,()\s]/gu, '');
  if (!/^-?\d+(?:\.\d+)?$/u.test(cleaned)) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  return negative ? -Math.abs(value) : value;
}

/** Parses a 4-digit fiscal year (`2000`..`2100`) from a number, string, or date string. */
export function parseFiscalYear(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 2000 && raw <= 2100 ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const m = /\b(20\d{2})\b/u.exec(raw);
  if (m?.[1] === undefined) return null;
  const y = Number.parseInt(m[1], 10);
  return Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : null;
}

/** Extracts an `asOf` ISO date (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`) from filing metadata. */
export function parseAfrAsOf(rawDate: unknown, fiscalYear: number | null): string | null {
  if (typeof rawDate === 'string' && rawDate.trim() !== '') {
    const normalized = normalizeAuditDate(rawDate);
    if (normalized !== null) return normalized;
  }
  return fiscalYear !== null ? String(fiscalYear) : null;
}

/** Cleans a unit or county label, rejecting any value carrying contact PII. */
export function cleanUnitLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = words(raw);
  if (cleaned === '' || containsAnyPii(cleaned) || looksPersonal(cleaned)) return null;
  if (cleaned === cleaned.toUpperCase() && /[A-Z]{3}/u.test(cleaned)) {
    return normalizeCase(cleaned);
  }
  return cleaned;
}

/** Safely extracts an official unit website URL, dropping emails/PII/suspicious domains. */
export function cleanOfficialSite(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = words(raw);
  if (trimmed === '' || trimmed.includes('@') || containsAnyPii(trimmed)) return null;
  return officialUrl(trimmed);
}

/**
 * Strips any PII columns from a flat string record (header -> value) before further inspection,
 * returning only non-PII normalized keys (`lowercase_trimmed`).
 */
export function stripPiiRecordFields(
  record: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (isPiiColumnHeader(key)) continue;
    safe[
      key
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, '_')
        .replace(/^_|_$/gu, '')
    ] = value;
  }
  return safe;
}

/** Finds the first matching column index in a normalized header list, ignoring PII headers. */
export function findHeaderIndex(headers: readonly string[], pattern: RegExp): number {
  for (let i = 0; i < headers.length; i += 1) {
    const h = headers[i] ?? '';
    if (isPiiColumnHeader(h)) continue;
    if (pattern.test(h)) return i;
  }
  return -1;
}

/** Reads the first non-empty string value among candidate normalized keys in a safe JSON object. */
export function pickString(
  obj: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim() !== '') return words(val);
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return '';
}

/** Reads the first non-null numeric/string value among candidate keys in a safe JSON object. */
export function pickValue(
  obj: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): unknown {
  for (const key of keys) {
    if (key in obj && obj[key] !== null && obj[key] !== undefined && obj[key] !== '') {
      return obj[key];
    }
  }
  return null;
}

/** Extracts an array from a parsed JSON value directly or from the first matching object key. */
export function extractJsonArray(parsed: unknown, keys: readonly string[]): readonly unknown[] {
  if (Array.isArray(parsed)) return parsed;
  if (typeof parsed !== 'object' || parsed === null) return [];
  const obj = parsed as Record<string, unknown>;
  for (const key of keys) {
    const candidate = obj[key];
    if (Array.isArray(candidate)) return candidate;
  }
  return [];
}

/** Normalizes a county name by stripping a trailing `County` suffix for `DirectoryUnit.county`. */
export function cleanCountyName(raw: unknown): string | null {
  const label = cleanUnitLabel(raw);
  if (label === null) return null;
  const stripped = words(label.replace(/\s+county$/iu, ''));
  return stripped === '' ? null : stripped;
}

/** Finalizes parsed AFR rows with deterministic zero-PII enforcement (`cleanRows`). */
export function finalizeAfrDirectoryRead(
  directory: string,
  sourceUrl: string,
  parsed: AfrParseOutput,
  documents = 1,
): DirectoryRead {
  const cleaned = cleanRows(parsed.rows);
  const droppedTotal = cleaned.droppedContact + parsed.droppedContactCount;
  if (cleaned.rows.length === 0 && parsed.budgets.length === 0) {
    return { kind: 'format', directory, url: sourceUrl };
  }
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedTotal, parsed.unreadLines.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unreadLines),
  };
}

/** Streams an AFR file strictly in memory (`transientStream: true`) with host allowlist validation. */
export async function streamAfrDocument(
  ctx: RunContext,
  url: string,
  state: string,
  allowedHosts: ReadonlySet<string>,
  maxBytes = 20_000_000,
): Promise<
  { readonly kind: 'ok'; readonly text: string; readonly finalUrl: string } | FetchFailure
> {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (!allowedHosts.has(host)) {
      return { kind: 'fetch_error', url };
    }
  } catch {
    return { kind: 'fetch_error', url };
  }
  const fetched = await streamTransient(ctx, url, state, maxBytes);
  if (fetched.kind !== 'ok') return fetched;
  return {
    kind: 'ok',
    text: fetched.bytes.toString('utf8'),
    finalUrl: fetched.finalUrl,
  };
}
