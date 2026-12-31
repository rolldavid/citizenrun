// Filing-paper edition & scope guard: extracts candidate election/edition years from PDF text,
// source URLs, and optional list-page anchor text (stripping PO Box/ZIP/5+ digit numbers and
// statutory/bill/session citations), and holds papers with stale editions, party-committee scope
// leakage onto public offices, or foreign-county scope mismatches.
import { SafeUrlSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { extractPdfText } from '../crawlers/text-pdf.ts';
import type { FormEntry } from './collect.ts';

export const FORM_EDITION_ALARM_REASONS = [
  'stale_edition',
  'party_committee_scope',
  'foreign_county',
] as const;
export type FormEditionAlarmReason = (typeof FORM_EDITION_ALARM_REASONS)[number];

export const FormEditionAlarmSchema = z.strictObject({
  state: StateCodeSchema,
  formId: z.string().min(1).max(80),
  title: z.string().min(1).max(300),
  reason: z.enum(FORM_EDITION_ALARM_REASONS),
  detectedYear: z.int().min(1900).max(2100).nullable(),
  nextElectionYear: z.int().min(1900).max(2100).nullable(),
  listPageUrl: SafeUrlSchema.nullable(),
  detectedCounty: z.string().min(1).max(120).nullable().optional(),
});
export type FormEditionAlarm = z.infer<typeof FormEditionAlarmSchema>;

export type FormEditionGuardInput = {
  readonly state: string;
  readonly entry: Pick<
    FormEntry,
    'id' | 'title' | 'source_url' | 'office_types' | 'jurisdiction_key' | 'list_page_url'
  >;
  readonly nextElectionYear?: number | null;
  readonly pdfText?: string | null;
  readonly listPageText?: string | null;
  /** Expected county name (e.g. `DeKalb` or `DeKalb County`) when `entry.jurisdiction_key` is county-scoped. */
  readonly expectedCountyName?: string | null;
};

export type FormEditionGuardResult = {
  readonly hold: boolean;
  readonly alarms: readonly FormEditionAlarm[];
  readonly detectedYears: readonly number[];
  readonly detectedYear: number | null;
  readonly detectedCounty: string | null;
};

const PARTY_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'party-committee',
  'party-precinct-committee',
]);

// --- Noise stripping before extracting election/edition years -----------------------------------

const PO_BOX_RE = /\b(?:P\.?\s*O\.?\s*Box|Post\s+Office\s+Box|Box)\s+[A-Z0-9-]+\b/giu;
const ZIP_PLUS_4_RE = /\b\d{5}\s*-\s*\d{4}\b/gu;
const LONG_DIGIT_RUN_RE = /\b\d{5,}\b/gu;
const PHONE_RE = /(?<!\d)(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}(?!\d)/gu;
const STREET_NUMBER_RE =
  /\b\d{4}\s+(?:(?:N|S|E|W|NE|NW|SE|SW)\.?\s+)?[A-Z][A-Za-z0-9.'-]*(?:\s+[A-Z][A-Za-z0-9.'-]*){0,2}\s+(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Way|Pkwy|Parkway|Hwy|Highway|Pl|Place|Ct|Court|Sq|Square)\b/giu;

const STATUTE_PATTERNS: readonly RegExp[] = [
  // Act of 1937, Act of June 3, 1937
  /\bAct\s+of\s+(?:[A-Za-z]+\s+\d{1,2},?\s+)?\d{4}\b/giu,
  // 2026 General Session, 2025 Regular Session, 2024 Special Session
  /\b\d{4}\s+(?:General|Regular|Special|Extraordinary|Legislative|Biennial)\s+Session\b/giu,
  // HB1256, HB 2025, SB 2026, H.B. 123 (2025)
  /\b(?:H\.?\s*B\.?|S\.?\s*B\.?|H\.?\s*R\.?|S\.?\s*R\.?|L\.?\s*B\.?|A\.?\s*B\.?|S\.?\s*F\.?|H\.?\s*F\.?)\s*\d{1,5}(?:\s*\(\d{4}\))?/giu,
  // P.L. 2025, P.L. 1995-12, Pub. L. 2024
  /\b(?:P\.?\s*L\.?|Pub\.?\s*L\.?)\s*(?:No\.?\s*)?\d{2,4}(?:[-–]\d+)?\b/giu,
  // State statutory code citations: RSMo, C.G.S., M.G.L., A.R.S., etc., with optional chapter/section/year
  /\b(?:RSMo|C\.G\.S\.?|M\.G\.L\.?|A\.R\.S\.?|O\.C\.G\.A\.?|N\.J\.S\.A\.?|K\.S\.A\.?|O\.R\.S\.?|R\.C\.W\.?|M\.C\.L\.?|U\.C\.A\.?|C\.R\.S\.?|M\.C\.A\.?|K\.R\.S\.?|N\.R\.S\.?|T\.C\.A\.?|A\.C\.A\.?|W\.S\.|F\.S\.|G\.S\.|I\.C\.)(?:\s*(?:§+|c\.|ch\.|chap\.|sec\.|art\.|pt\.)?\s*[0-9A-Za-z.:-]+,?){0,6}(?:\s*(?:\((?:Supp\.?\s*)?\d{4}\)|\d{4}))?/giu,
  // Sec. / Section citations with a year
  /\bSec(?:tion|\.)\s*[0-9A-Za-z.:-]+(?:\s*,?\s*(?:Act\s+of\s+)?(?:\(\d{4}\)|\d{4}))?/giu,
  // Chapter / Laws of / Amended / Enacted / Approved + year
  /\b(?:Laws?\s+of|Amended(?:\s+by)?|Enacted(?:\s+in)?|Approved(?:\s+in)?|Adopted(?:\s+in)?)\s+(?:[A-Za-z]+\s+\d{1,2},?\s+)?\d{4}\b/giu,
  // Copyright notices
  /\b(?:Copyright|©|\(c\))\s*\d{4}(?:\s*[-–—]\s*\d{4})?/giu,
];

/** Strips PO boxes, ZIPs, 5+ digit numbers, phone numbers, and statutory/bill/session citations. */
export function stripNonEditionYearNoise(raw: string): string {
  let cleaned = raw
    .replace(PO_BOX_RE, ' ')
    .replace(ZIP_PLUS_4_RE, ' ')
    .replace(PHONE_RE, ' ')
    .replace(STREET_NUMBER_RE, ' ')
    .replace(LONG_DIGIT_RUN_RE, ' ');
  for (const pattern of STATUTE_PATTERNS) {
    cleaned = cleaned.replace(pattern, ' ');
  }
  return cleaned.replace(/\s+/gu, ' ').trim();
}

const EDITION_YEAR_RE = /(?<!\d)(20[0-3]\d)(?!\d)/gu;

/** Extracts candidate 4-digit election/edition years (`2000..2039`) from cleaned form text. */
export function extractEditionYearsFromText(raw: string | null | undefined): number[] {
  if (raw === null || raw === undefined || raw.trim() === '') return [];
  const cleaned = stripNonEditionYearNoise(raw);
  const years = new Set<number>();
  for (const match of cleaned.matchAll(EDITION_YEAR_RE)) {
    const year = Number.parseInt(match[1] ?? '', 10);
    if (year >= 2000 && year <= 2039) {
      years.add(year);
    }
  }
  return [...years].sort((a, b) => a - b);
}

/** Extracts candidate 4-digit election/edition years (`2000..2039`) from a URL path/query. */
export function extractEditionYearsFromUrl(url: string): number[] {
  let target = url;
  try {
    const parsed = new URL(url);
    target = `${parsed.pathname} ${parsed.search}`;
  } catch {
    // Keep raw string fallback.
  }
  // Strip any 5+ digit numbers before matching 4-digit years so `202801` never reads as `2028`.
  const cleaned = target.replace(/\d{5,}/gu, ' ');
  const years = new Set<number>();
  for (const match of cleaned.matchAll(EDITION_YEAR_RE)) {
    const year = Number.parseInt(match[1] ?? '', 10);
    if (year >= 2000 && year <= 2039) {
      years.add(year);
    }
  }
  return [...years].sort((a, b) => a - b);
}

// --- Party-committee scope guard ---------------------------------------------------------------

const PARTY_COMMITTEE_SCOPE_RE =
  /\b(?:party\s+committee|precinct\s+committee(?:man|woman|person|member)|ward\s+committee(?:man|woman|person|member)?)\b/iu;

const PARTY_COMMITTEE_EXCLUSION_RE =
  /\b(?:not\s+(?:for|to\s+be\s+used\s+by)|except|excluding|other\s+than)\b[^.\n]{0,50}\b(?:party\s+committee|precinct\s+committee(?:man|woman|person|member)|ward\s+committee)\b/iu;

function servesNonPartyPublicOffices(officeTypes: readonly string[] | null): boolean {
  if (officeTypes === null) return true;
  return officeTypes.some((id) => !PARTY_OFFICE_TYPES.has(id));
}

function hasPartyCommitteeScopeText(text: string): boolean {
  if (!PARTY_COMMITTEE_SCOPE_RE.test(text)) return false;
  const withoutExclusions = text.replace(PARTY_COMMITTEE_EXCLUSION_RE, ' ');
  return PARTY_COMMITTEE_SCOPE_RE.test(withoutExclusions);
}

// --- Foreign-county scope guard ----------------------------------------------------------------

const GENERIC_COUNTY_PREFIXES: ReadonlySet<string> = new Set([
  'a',
  'an',
  'any',
  'applicable',
  'appropriate',
  'ballot',
  'candidate',
  'clerk',
  'commission',
  'committee',
  'corresponding',
  'designating',
  'each',
  'election',
  'elections',
  'every',
  'filing',
  'for',
  'from',
  'home',
  'in',
  'local',
  'multi',
  'my',
  'name',
  'nominating',
  'of',
  'on',
  'or',
  'other',
  'our',
  'per',
  'respective',
  'residence',
  'said',
  'same',
  'single',
  'state',
  'that',
  'the',
  'their',
  'this',
  'to',
  'voter',
  'which',
  'with',
  'your',
]);

const COUNTY_NAME_RE =
  /\b([A-Z][a-zA-Z.'-]*(?:\s+[A-Z][a-zA-Z.'-]*){0,2})\s+County\b(?:\s+(?:Board\s+of\s+Elections|Election\s+(?:Board|Commission|Department|Office|Supervisor)|Clerk|Auditor|Recorder|Registrar|Commissioners?))?/gu;

function normalizeCountyName(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\bcounty\b/gu, ' ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function extractMentionedCounties(text: string): string[] {
  const found = new Map<string, string>();
  for (const match of text.matchAll(COUNTY_NAME_RE)) {
    const rawPrefix = (match[1] ?? '').trim();
    if (rawPrefix === '') continue;
    const words = rawPrefix.split(/\s+/u);
    // Strip leading generic words like "In Fulton" -> "Fulton" or "The Cook" -> "Cook".
    let start = 0;
    while (
      start < words.length &&
      GENERIC_COUNTY_PREFIXES.has((words[start] ?? '').toLowerCase())
    ) {
      start += 1;
    }
    const stem = words.slice(start).join(' ').trim();
    if (stem === '') continue;
    const stemWords = stem.toLowerCase().split(/\s+/u);
    if (stemWords.every((w) => GENERIC_COUNTY_PREFIXES.has(w))) continue;
    const norm = normalizeCountyName(stem);
    if (norm === '' || norm.length < 2) continue;
    if (!found.has(norm)) found.set(norm, stem);
  }
  return [...found.values()];
}

/**
 * Evaluates a filing form against edition staleness, party-committee scope leakage, and
 * foreign-county scope mismatches.
 */
export function evaluateFormEditionGuard(input: FormEditionGuardInput): FormEditionGuardResult {
  const state = StateCodeSchema.parse(input.state.trim().toUpperCase());
  const { entry } = input;
  const listPageUrl = entry.list_page_url ?? null;
  const nextElectionYear =
    input.nextElectionYear !== undefined && input.nextElectionYear !== null
      ? input.nextElectionYear
      : null;

  const pdfYears = extractEditionYearsFromText(input.pdfText);
  const urlYears = extractEditionYearsFromUrl(entry.source_url);
  const titleYears = extractEditionYearsFromText(entry.title);
  const listYears = extractEditionYearsFromText(input.listPageText);

  const detectedYears = [...new Set([...pdfYears, ...urlYears, ...titleYears, ...listYears])].sort(
    (a, b) => a - b,
  );
  const detectedYear =
    detectedYears.length > 0 ? (detectedYears[detectedYears.length - 1] ?? null) : null;

  const alarms: FormEditionAlarm[] = [];

  // 1. Stale edition check: detected edition/election year < nextElectionYear.
  if (nextElectionYear !== null && detectedYear !== null && detectedYear < nextElectionYear) {
    alarms.push(
      FormEditionAlarmSchema.parse({
        state,
        formId: entry.id,
        title: entry.title,
        reason: 'stale_edition',
        detectedYear,
        nextElectionYear,
        listPageUrl,
      }),
    );
  }

  // 2. Party-committee scope check when entry serves non-party public offices.
  const scopeText = [entry.title, input.listPageText ?? '', (input.pdfText ?? '').slice(0, 4000)]
    .filter((part) => part.trim() !== '')
    .join('\n');
  if (servesNonPartyPublicOffices(entry.office_types) && hasPartyCommitteeScopeText(scopeText)) {
    alarms.push(
      FormEditionAlarmSchema.parse({
        state,
        formId: entry.id,
        title: entry.title,
        reason: 'party_committee_scope',
        detectedYear,
        nextElectionYear,
        listPageUrl,
      }),
    );
  }

  // 3. Foreign-county scope check.
  const titleAndListCounties = extractMentionedCounties(
    [entry.title, input.listPageText ?? ''].join('\n'),
  );
  const headerCounties = extractMentionedCounties((input.pdfText ?? '').slice(0, 2500));
  // Use title/list counties first; for PDF header, ignore multi-county statewide tables (>= 3 counties).
  const candidateCounties =
    titleAndListCounties.length > 0
      ? titleAndListCounties
      : headerCounties.length > 0 && headerCounties.length <= 2
        ? headerCounties
        : [];
  let detectedCounty: string | null = candidateCounties[0] ?? null;

  if (candidateCounties.length > 0) {
    if (entry.jurisdiction_key === null) {
      // Statewide entry naming a specific county paper.
      alarms.push(
        FormEditionAlarmSchema.parse({
          state,
          formId: entry.id,
          title: entry.title,
          reason: 'foreign_county',
          detectedYear,
          nextElectionYear,
          listPageUrl,
          detectedCounty: `${detectedCounty ?? ''} County`.trim(),
        }),
      );
    } else if (
      input.expectedCountyName !== undefined &&
      input.expectedCountyName !== null &&
      input.expectedCountyName.trim() !== ''
    ) {
      const expectedNorm = normalizeCountyName(input.expectedCountyName);
      const mismatch = candidateCounties.find((c) => normalizeCountyName(c) !== expectedNorm);
      if (mismatch !== undefined) {
        detectedCounty = mismatch;
        alarms.push(
          FormEditionAlarmSchema.parse({
            state,
            formId: entry.id,
            title: entry.title,
            reason: 'foreign_county',
            detectedYear,
            nextElectionYear,
            listPageUrl,
            detectedCounty: `${mismatch} County`,
          }),
        );
      }
    }
  }

  return {
    hold: alarms.length > 0,
    alarms,
    detectedYears,
    detectedYear,
    detectedCounty,
  };
}

/**
 * Extracts text from PDF bytes via `extractPdfText` (absorbing unreadable-PDF failures) and runs
 * `evaluateFormEditionGuard`.
 */
export async function evaluateFormEditionGuardFromPdf(
  input: Omit<FormEditionGuardInput, 'pdfText'> & { readonly pdfBytes: Uint8Array | null },
): Promise<FormEditionGuardResult> {
  let pdfText: string | null = null;
  if (input.pdfBytes !== null && input.pdfBytes.byteLength > 0) {
    try {
      const extracted = await extractPdfText(input.pdfBytes, input.entry.source_url);
      pdfText = extracted.text;
    } catch {
      pdfText = null;
    }
  }
  return evaluateFormEditionGuard({
    ...input,
    pdfText,
  });
}
