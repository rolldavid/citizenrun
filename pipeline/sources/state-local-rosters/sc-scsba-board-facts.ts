// South Carolina School Boards Association (SCSBA) Board Member Selection facts table reader
// (`https://scsba.org/general/aboutus_schoolboardfacts_bdmemberselection.pdf`).
//
// Parses the per-district table rows from the SCSBA School Board Member Selection PDF (June 2026
// edition): district name, total board members, single-member district seats, at-large seats, term
// length (years), election year parity (even / odd / both), election month (1-12), and selection
// method (elected vs appointed).
//
// Accuracy and precedence rules:
// - Trusts ONLY parsed per-district table rows; ignores top/bottom prose summary totals whose
//   printed counts do not sum to 72 districts.
// - Marks verified board-size output as association-sourced Grade B (`grade: 'B'`,
//   `basis: 'official_source'`) so any official state or county source always takes precedence.
// - Strips any inline personal contact data immediately in memory and cleans all emitted rows.
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { PdfUnreadable, extractPdfText, isHtmlAtPdfUrl } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { VerifiedBoardSizeRowInput } from '../../stages/expand/board-sizes.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, SelectionMethod } from './types.ts';

export const SOURCE_IDS = ['sc-scsba-board-facts'] as const;

export const SC_SCSBA_BOARD_FACTS_URL =
  'https://scsba.org/general/aboutus_schoolboardfacts_bdmemberselection.pdf';

export const SC_SCSBA_DEFAULT_AS_OF = '2026-06';

export const SC_SCSBA_BOARD_FACTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'SC',
  name: 'South Carolina School Boards Association Board Member Selection Facts',
  publisher: 'South Carolina School Boards Association',
  url: SC_SCSBA_BOARD_FACTS_URL,
  hosts: ['scsba.org', 'www.scsba.org'],
  form: 'pdf',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: [
    'bodyName',
    'bodySize',
    'termYears',
    'electionMonth',
    'electionMethod',
    'electedFrom',
    'selection',
    'asOf',
  ],
  notes:
    'Association-sourced Grade B school board facts table from SCSBA (June 2026 edition). Reads only per-district table rows (ignoring prose summary counts) so official state or county records always take precedence.',
};

const MAX_PDF_BYTES = 15_000_000;
const IsoDateSchema = z.iso.date();

export type ScScsbaElectionParity = 'even' | 'odd' | 'both';

/** One South Carolina school district row parsed from the SCSBA board selection table. */
export type ScScsbaDistrictFact = {
  readonly districtName: string;
  readonly county: string | null;
  readonly totalMembers: number;
  readonly singleMemberSeats: number;
  readonly atLargeSeats: number;
  readonly termYears: number | null;
  readonly electionYearParity: ScScsbaElectionParity | null;
  readonly electionMonth: number | null;
  readonly selection: SelectionMethod;
  readonly asOf: string;
  readonly rawLine: string;
};

export type ParseScScsbaBoardFactsOptions = {
  readonly asOf?: string;
  readonly readOn?: string;
  readonly sourceUrl?: string;
};

export type ParseScScsbaBoardFactsResult = {
  readonly facts: readonly ScScsbaDistrictFact[];
  readonly rows: readonly DirectoryRow[];
  readonly asOf: string;
  readonly unread: readonly string[];
};

const MONTH_MAP: Readonly<Record<string, number>> = Object.freeze({
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
});

const MONTH_TOKEN_RE =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\b/iu;

const EDITION_MONTH_YEAR_RE =
  /\b(?:revised|updated|as\s+of|edition)?\s*(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(20\d{2})\b/iu;

const INLINE_EMAIL_RE = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/giu;
const INLINE_PHONE_RE = /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/gu;

/** Prose and summary lines that must NEVER be read as district table rows. */
const PROSE_OR_SUMMARY_RE =
  /^(?:totals?|grand\s+total|summary|notes?\s*:|source\s*:|page\s+\d+|south\s+carolina\s+school\s+boards|school\s+board\s+(?:facts|member\s+selection)|board\s+member\s+selection|district\s+(?:name\s+)?(?:total|members|seats|size|method)|of\s+(?:south\s+carolina'?s|the)\s+\d+|there\s+are\s+\d+|\d+\s+(?:school\s+)?districts?\b|[*†‡•]|\(?compiled|\(?prepared|\(?revised|\(?updated)/iu;

const NARRATIVE_PROSE_RE =
  /\b(?:south\s+carolina\s+has|across\s+the\s+state|districts?\s+(?:elect|hold|have|appoint)|are\s+(?:elected|appointed)\s+(?:in|by|to)|summary\s+of|does\s+not\s+include|in\s+total|combined\s+total)\b/iu;

function stripInlineContact(raw: string): string {
  return words(raw.replace(INLINE_EMAIL_RE, ' ').replace(INLINE_PHONE_RE, ' '));
}

function detectEditionAsOf(text: string): string | null {
  const head = text.slice(0, 1500);
  const m = EDITION_MONTH_YEAR_RE.exec(head);
  if (m?.[1] === undefined || m[2] === undefined) return null;
  const month = MONTH_MAP[m[1].toLowerCase().replace(/\.$/u, '')];
  if (month === undefined) return null;
  return `${m[2]}-${String(month).padStart(2, '0')}`;
}

function parseMonthNumber(raw: string): number | null {
  const m = MONTH_TOKEN_RE.exec(raw);
  if (m?.[1] === undefined) return null;
  return MONTH_MAP[m[1].toLowerCase().replace(/\.$/u, '')] ?? null;
}

function parseParity(raw: string): ScScsbaElectionParity | null {
  const lower = raw.toLowerCase();
  if (
    /\b(?:both|annual(?:ly)?|every\s+year|even\s*(?:\/|&|and|-)\s*odd|odd\s*(?:\/|&|and|-)\s*even)\b/u.test(
      lower,
    )
  ) {
    return 'both';
  }
  const hasEven = /\beven\b/u.test(lower);
  const hasOdd = /\bodd\b/u.test(lower);
  if (hasEven && hasOdd) return 'both';
  if (hasEven) return 'even';
  if (hasOdd) return 'odd';
  return null;
}

function parseSelection(raw: string): SelectionMethod | null {
  if (/\bappointed\b/iu.test(raw)) return 'appointed';
  if (/\belected\b/iu.test(raw)) return 'elected';
  return null;
}

function parseSmallInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (/^(?:-|–|—|n\/a|none)$/iu.test(trimmed)) return 0;
  if (!/^\d{1,2}$/u.test(trimmed)) return null;
  return Number(trimmed);
}

function parseTermYears(raw: string): number | null {
  const m = /\b([1-8])\s*(?:-?\s*yr\.?|-?\s*years?)?\b/iu.exec(raw);
  if (m?.[1] === undefined) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 8 ? n : null;
}

function inferCountyFromDistrict(districtName: string): string | null {
  const cleaned = words(districtName)
    .replace(/\s*\([^)]*\)\s*$/u, '')
    .replace(/\s+County\s+School\s+District.*$/iu, '')
    .replace(/\s+School\s+District.*$/iu, '')
    .replace(/\s+District\s+\d+[A-Z]?$/iu, '')
    .replace(/\s+\d+[A-Z]?$/u, '')
    .trim();
  if (cleaned === '' || cleaned.includes('/') || cleaned.includes('-')) return null;
  return cleaned;
}

function cleanDistrictName(raw: string): string {
  return words(raw)
    .replace(/[*†‡]+$/gu, '')
    .replace(/\s{2,}/gu, ' ')
    .trim();
}

function isValidDistrictLabel(name: string): boolean {
  if (name.length < 3 || name.length > 75) return false;
  if (looksPersonal(name)) return false;
  if (PROSE_OR_SUMMARY_RE.test(name) || NARRATIVE_PROSE_RE.test(name)) return false;
  if (/^\d+$/u.test(name)) return false;
  if (/^(?:total|totals|summary|statewide|all\s+districts?|average|median)$/iu.test(name)) {
    return false;
  }
  return /[A-Za-z]{3,}/u.test(name);
}

function formatElectedFrom(
  fact: Pick<ScScsbaDistrictFact, 'selection' | 'singleMemberSeats' | 'atLargeSeats'>,
): string | null {
  if (fact.selection === 'appointed') return null;
  if (fact.singleMemberSeats > 0 && fact.atLargeSeats > 0) {
    return `${String(fact.singleMemberSeats)} Single-member, ${String(fact.atLargeSeats)} At-large`;
  }
  if (fact.singleMemberSeats > 0) return 'Single-member districts';
  if (fact.atLargeSeats > 0) return 'At-large';
  return null;
}

function formatElectionMethod(
  fact: Pick<ScScsbaDistrictFact, 'selection' | 'electionYearParity'>,
): string {
  if (fact.selection === 'appointed') return 'Appointed';
  if (fact.electionYearParity === 'even') return 'Even-year elections';
  if (fact.electionYearParity === 'odd') return 'Odd-year elections';
  if (fact.electionYearParity === 'both') return 'Even and odd-year elections';
  return 'Elected';
}

function parseSeatBreakdown(
  singleRaw: string,
  atLargeRaw: string,
  total: number,
  selection: SelectionMethod,
): { readonly singleMemberSeats: number; readonly atLargeSeats: number } | null {
  const sm = parseSmallInt(singleRaw);
  const al = parseSmallInt(atLargeRaw);
  if (sm === null || al === null) return null;
  if (selection === 'appointed' && sm === 0 && al === 0) {
    return { singleMemberSeats: 0, atLargeSeats: 0 };
  }
  if (sm + al !== total) return null;
  return { singleMemberSeats: sm, atLargeSeats: al };
}

function parseTabularLine(line: string, asOf: string): ScScsbaDistrictFact | null {
  const cleaned = stripInlineContact(line);
  if (cleaned === '' || PROSE_OR_SUMMARY_RE.test(cleaned) || NARRATIVE_PROSE_RE.test(cleaned)) {
    return null;
  }

  // Split by tab, pipe, or 2+ spaces first (standard PDF table text layout).
  const cols = line
    .replace(INLINE_EMAIL_RE, ' ')
    .replace(INLINE_PHONE_RE, ' ')
    .split(/\t+|\s*\|\s*|\s{2,}/u)
    .map((c) => words(c))
    .filter(Boolean);

  if (cols.length >= 6) {
    const districtName = cleanDistrictName(cols[0] ?? '');
    if (!isValidDistrictLabel(districtName)) return null;

    const totalMembers = parseSmallInt(cols[1] ?? '');
    if (totalMembers === null || totalMembers < 3 || totalMembers > 25) return null;

    // Layout A (8 columns): District | Total | Single-Member | At-Large | Term | Parity | Month | Selection
    // Layout B (7 columns): District | Total | Single-Member | At-Large | Term | Parity | Month (implicit Elected unless Appointed)
    const tailText = cols.slice(2).join(' ');
    const explicitSelection = parseSelection(tailText);
    const selection: SelectionMethod = explicitSelection ?? 'elected';

    const breakdown = parseSeatBreakdown(cols[2] ?? '', cols[3] ?? '', totalMembers, selection);
    if (breakdown !== null) {
      const termYears = parseTermYears(cols[4] ?? '');
      const restCols = cols.slice(5);
      const restJoined = restCols.join(' ');
      const electionYearParity = selection === 'appointed' ? null : parseParity(restJoined);
      const electionMonth = selection === 'appointed' ? null : parseMonthNumber(restJoined);
      if (selection === 'elected' && electionYearParity === null && electionMonth === null) {
        return null;
      }
      return {
        districtName,
        county: inferCountyFromDistrict(districtName),
        totalMembers,
        singleMemberSeats: breakdown.singleMemberSeats,
        atLargeSeats: breakdown.atLargeSeats,
        termYears,
        electionYearParity,
        electionMonth,
        selection,
        asOf,
        rawLine: cleaned,
      };
    }

    // Layout C (6-7 columns): District | Total | Composition ("5 SM / 2 AL" or "7 At-Large") | Term | Parity | Month | [Selection]
    const comp = cols[2] ?? '';
    let singleMemberSeats = 0;
    let atLargeSeats = 0;
    let compValid = false;
    const mixedComp =
      /(\d{1,2})\s*(?:single[- ]?member|sm|district)\b.*?(\d{1,2})\s*(?:at[- ]?large|al)\b/iu.exec(
        comp,
      );
    const mixedReverse =
      /(\d{1,2})\s*(?:at[- ]?large|al)\b.*?(\d{1,2})\s*(?:single[- ]?member|sm|district)\b/iu.exec(
        comp,
      );
    if (mixedComp?.[1] !== undefined && mixedComp[2] !== undefined) {
      singleMemberSeats = Number(mixedComp[1]);
      atLargeSeats = Number(mixedComp[2]);
      compValid = singleMemberSeats + atLargeSeats === totalMembers;
    } else if (mixedReverse?.[1] !== undefined && mixedReverse[2] !== undefined) {
      atLargeSeats = Number(mixedReverse[1]);
      singleMemberSeats = Number(mixedReverse[2]);
      compValid = singleMemberSeats + atLargeSeats === totalMembers;
    } else if (/\b(?:single[- ]?member|district)\b/iu.test(comp)) {
      singleMemberSeats = totalMembers;
      atLargeSeats = 0;
      compValid = true;
    } else if (/\bat[- ]?large\b/iu.test(comp)) {
      singleMemberSeats = 0;
      atLargeSeats = totalMembers;
      compValid = true;
    } else if (selection === 'appointed') {
      compValid = true;
    }

    if (compValid) {
      const termYears = parseTermYears(cols[3] ?? '');
      const restJoined = cols.slice(4).join(' ');
      const electionYearParity = selection === 'appointed' ? null : parseParity(restJoined);
      const electionMonth = selection === 'appointed' ? null : parseMonthNumber(restJoined);
      if (selection === 'elected' && electionYearParity === null && electionMonth === null) {
        return null;
      }
      return {
        districtName,
        county: inferCountyFromDistrict(districtName),
        totalMembers,
        singleMemberSeats,
        atLargeSeats,
        termYears,
        electionYearParity,
        electionMonth,
        selection,
        asOf,
        rawLine: cleaned,
      };
    }
  }

  // Fallback single-space regex for PDF extractors that collapse column gaps:
  // `<District> <Total> <SingleMember> <AtLarge> <Term> <Parity|-> <Month|-> <Elected|Appointed>`
  const compactMatch =
    /^([A-Za-z][A-Za-z0-9/().' -]{2,65}?)\s+(\d{1,2})\s+(\d{1,2}|[-–—])\s+(\d{1,2}|[-–—])\s+(\d)\s*(?:yrs?\.?|years?)?\s+(even\/odd|odd\/even|even|odd|both|annual|n\/a|[-–—])\s+((?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?|n\/a|[-–—])\s+(elected|appointed)$/iu.exec(
      cleaned,
    );
  if (compactMatch !== null) {
    const districtName = cleanDistrictName(compactMatch[1] ?? '');
    if (!isValidDistrictLabel(districtName)) return null;
    const totalMembers = Number(compactMatch[2]);
    if (totalMembers < 3 || totalMembers > 25) return null;
    const selection = parseSelection(compactMatch[8] ?? '');
    if (selection === null) return null;
    const breakdown = parseSeatBreakdown(
      compactMatch[3] ?? '',
      compactMatch[4] ?? '',
      totalMembers,
      selection,
    );
    if (breakdown === null) return null;
    const termYears = parseTermYears(compactMatch[5] ?? '');
    const electionYearParity =
      selection === 'appointed' ? null : parseParity(compactMatch[6] ?? '');
    const electionMonth =
      selection === 'appointed' ? null : parseMonthNumber(compactMatch[7] ?? '');
    return {
      districtName,
      county: inferCountyFromDistrict(districtName),
      totalMembers,
      singleMemberSeats: breakdown.singleMemberSeats,
      atLargeSeats: breakdown.atLargeSeats,
      termYears,
      electionYearParity,
      electionMonth,
      selection,
      asOf,
      rawLine: cleaned,
    };
  }

  return null;
}

/**
 * Parses extracted text from the SCSBA School Board Member Selection PDF table into structured
 * `ScScsbaDistrictFact` records and clean `DirectoryRow` entries.
 *
 * Trusts ONLY per-district table rows and skips top/bottom prose summary totals.
 */
export function parseScScsbaBoardFactsText(
  text: string,
  opts: ParseScScsbaBoardFactsOptions = {},
): ParseScScsbaBoardFactsResult {
  const detectedAsOf = detectEditionAsOf(text);
  const asOf = opts.asOf ?? detectedAsOf ?? SC_SCSBA_DEFAULT_AS_OF;
  const readOn =
    opts.readOn !== undefined && IsoDateSchema.safeParse(opts.readOn).success
      ? opts.readOn
      : `${asOf}-01`;
  const sourceUrl = opts.sourceUrl ?? SC_SCSBA_BOARD_FACTS_URL;

  const facts: ScScsbaDistrictFact[] = [];
  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const rawLine of text.replace(/\r\n?/gu, '\n').split('\n')) {
    const trimmed = rawLine.trim();
    if (trimmed === '') continue;
    const fact = parseTabularLine(rawLine, asOf);
    if (fact === null) {
      // Record non-empty, non-prose lines with tabular digits for diagnostics only.
      const sanitized = stripInlineContact(trimmed);
      if (
        sanitized !== '' &&
        !PROSE_OR_SUMMARY_RE.test(sanitized) &&
        !NARRATIVE_PROSE_RE.test(sanitized) &&
        /\d/u.test(sanitized) &&
        sanitized.length <= 120
      ) {
        unread.push(sanitized);
      }
      continue;
    }

    const key = fact.districtName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    facts.push(fact);

    const electedFrom = formatElectedFrom(fact);
    const electionMethod = formatElectionMethod(fact);
    const quoteParts = [
      `SCSBA School Board Member Selection (${asOf}, association grade B):`,
      fact.districtName,
      `${String(fact.totalMembers)} members`,
      electedFrom,
      fact.termYears !== null ? `${String(fact.termYears)}-year terms` : null,
      electionMethod,
    ].filter(Boolean);

    rawRows.push(
      directoryRow({
        directory: SC_SCSBA_BOARD_FACTS.key,
        unit: {
          state: 'SC',
          name: fact.districtName,
          kind: 'school_district',
          county: fact.county,
        },
        officeTitle: 'School Board Trustee',
        bodyName: 'Board of Trustees',
        bodySize: fact.totalMembers,
        termYears: fact.termYears,
        electionMonth: fact.electionMonth,
        electionMethod,
        electedFrom,
        selection: fact.selection,
        asOf,
        sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    facts,
    rows: cleaned.rows,
    asOf,
    unread: withoutContact(unread),
  };
}

function scDistrictSlug(districtName: string): string {
  return districtName
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

/**
 * Converts elected SCSBA district facts into verified board-size rows marked Grade B
 * (`grade: 'B'`, `basis: 'official_source'`) so any official county or state source always wins.
 * Appointed boards are omitted from elected board-size rows.
 */
export function toScScsbaVerifiedBoardSizeRows(
  facts: readonly ScScsbaDistrictFact[],
  sourceUrl: string = SC_SCSBA_BOARD_FACTS_URL,
  opts: { readonly unitKeyByDistrict?: ReadonlyMap<string, string> } = {},
): VerifiedBoardSizeRowInput[] {
  const out: VerifiedBoardSizeRowInput[] = [];
  for (const fact of facts) {
    if (fact.selection !== 'elected') continue;
    const arrangement: 'at_large' | 'district' | 'mixed' | undefined =
      fact.singleMemberSeats > 0 && fact.atLargeSeats > 0
        ? 'mixed'
        : fact.singleMemberSeats > 0
          ? 'district'
          : fact.atLargeSeats > 0
            ? 'at_large'
            : undefined;
    const asOfYearMatch = /^(20\d{2})/u.exec(fact.asOf);
    const asOfYear = asOfYearMatch?.[1] !== undefined ? Number(asOfYearMatch[1]) : undefined;
    const unitKey =
      opts.unitKeyByDistrict?.get(fact.districtName) ??
      opts.unitKeyByDistrict?.get(fact.districtName.toLowerCase()) ??
      `sc-school:${scDistrictSlug(fact.districtName)}`;

    out.push({
      state: 'SC',
      unit_key: unitKey,
      office_type_id: 'school-board',
      seats: fact.totalMembers,
      basis: 'official_source',
      source_url: sourceUrl,
      quote: words(
        `SCSBA association table (${fact.asOf}): ${fact.districtName} — ${String(fact.totalMembers)} members (${String(fact.singleMemberSeats)} single-member, ${String(fact.atLargeSeats)} at-large)`,
      ),
      ...(arrangement === undefined ? {} : { arrangement }),
      grade: 'B',
      ...(asOfYear === undefined ? {} : { as_of: asOfYear }),
      ...(fact.termYears === null ? {} : { term_years: fact.termYears }),
    });
  }
  return out;
}

/** Fetches and parses the SCSBA School Board Member Selection PDF table. */
export async function readScScsbaBoardFacts(
  ctx: RunContext,
  opts: { readonly url?: string; readonly asOf?: string } = {},
): Promise<DirectoryRead> {
  const url = opts.url ?? SC_SCSBA_BOARD_FACTS_URL;
  const fetched = await fetchBody(ctx, url, {
    class: 'crawl',
    maxBytes: MAX_PDF_BYTES,
    state: 'SC',
  });
  if (fetched.kind !== 'ok') {
    return readFailure(SC_SCSBA_BOARD_FACTS.key, fetched);
  }
  if (isHtmlAtPdfUrl(fetched.finalUrl, fetched.contentType, fetched.bytes, true)) {
    return { kind: 'format', directory: SC_SCSBA_BOARD_FACTS.key, url: fetched.finalUrl };
  }

  let pdfText: string;
  try {
    const extracted = await extractPdfText(fetched.bytes);
    pdfText = extracted.text;
  } catch (err) {
    if (err instanceof PdfUnreadable) {
      return { kind: 'format', directory: SC_SCSBA_BOARD_FACTS.key, url: fetched.finalUrl };
    }
    throw err;
  }

  const parsed = parseScScsbaBoardFactsText(pdfText, {
    ...(opts.asOf === undefined ? {} : { asOf: opts.asOf }),
    readOn: ctx.today,
    sourceUrl: fetched.finalUrl,
  });
  if (parsed.rows.length === 0) {
    return { kind: 'format', directory: SC_SCSBA_BOARD_FACTS.key, url: fetched.finalUrl };
  }

  return {
    kind: 'ok',
    directory: SC_SCSBA_BOARD_FACTS.key,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, 0, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
    fetchedBytes: fetched.bytes.byteLength,
  };
}
